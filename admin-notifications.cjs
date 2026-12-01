// Server-only administration alerts. Never import this file into browser code.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const allowedActions = new Set([
  'auth.login', 'account.login', 'client_login', 'login',
  'registration.submitted', 'registration.requester', 'account.registered',
  'scanner.import', 'amlak.login', 'amlak.register', 'amlak.invite_registered',
  'amlak.scanner_import', 'scanner.completed',
  'password_reset.requested', 'password_reset.emailed',
  'password_reset.completed', 'password_reset.completed_by_email',
  'payment.received', 'payment.failed', 'payment.review', 'payment.renewed',
  'subscription.selected', 'subscription.resumed', 'subscription.cancelled', 'subscription.expiring', 'subscription.expired',
  'scanner.linked', 'scanner.failed', 'support.message', 'client.problem',
  'account.recovery', 'account.password', 'order.created', 'ad.created',
  'ad.reported', 'whatsapp.click'
]);
const isAllowedAction = action => allowedActions.has(action);

const labels = {
  'payment.received': 'دفع ناجح', 'payment.failed': 'دفع متعثر يحتاج متابعة',
  'payment.review': 'دفعة تحتاج مراجعة', 'payment.renewed': 'تجديد اشتراك مدفوع',
  'subscription.selected': 'اختيار باقة للاشتراك', 'subscription.resumed': 'تفعيل التجديد التلقائي', 'subscription.cancelled': 'إيقاف التجديد التلقائي',
  'subscription.expiring': 'اشتراك يوشك على الانتهاء',
  'subscription.expired': 'انتهت التجربة وتحتاج متابعة الاشتراك',
  'scanner.linked': 'تم ربط الإضافة بالحساب', 'scanner.failed': 'تعذرت المزامنة وتحتاج متابعة',
  'ad.reported': 'بلاغ على إعلان يحتاج متابعة',
  'scanner.completed': 'إتمام مزامنة ناجز',
  'password_reset.completed_by_email': 'إعادة تعيين كلمة المرور',
  'amlak.login': 'تسجيل دخول',
  'amlak.register': 'تسجيل حساب جديد',
  'amlak.invite_registered': 'تسجيل حساب جديد',
  'amlak.scanner_import': 'إتمام مزامنة إيجار',
  'auth.login': 'تسجيل دخول', 'registration.submitted': 'تسجيل حساب جديد',
  'registration.requester': 'تسجيل حساب جديد', 'scanner.import': 'إتمام مزامنة ناجز',
  'password_reset.requested': 'طلب إعادة تعيين كلمة المرور',
  'password_reset.emailed': 'طلب إعادة تعيين كلمة المرور',
  'password_reset.completed': 'إعادة تعيين كلمة المرور',
  'task.created': 'نشر مهمة جديدة', 'case_market.created': 'نشر إعلان فرصة قضية',
  'client_login': 'دخول بوابة العميل', 'login': 'دخول بوابة العميل',
  'message_sent': 'إرسال رسالة في بوابة العميل', 'support.message': 'رسالة دعم جديدة',
  'client.problem': 'مشكلة تحتاج متابعة', 'order.created': 'إنشاء طلب جديد',
  'inquiry.created': 'إرسال استفسار جديد', 'feedback.created': 'إرسال تقييم',
  'whatsapp.click': 'الضغط على التواصل عبر واتساب (لا يؤكد إرسال رسالة)',
  'phone.click': 'الضغط على الاتصال', 'page.view': 'فتح صفحة',
  'ad.created': 'نشر إعلان جديد', 'ad.updated': 'تعديل إعلان',
  'ad.deleted': 'حذف إعلان', 'ad.contact': 'طلب التواصل بشأن إعلان',
  'account.registered': 'تسجيل حساب جديد', 'account.password': 'تغيير كلمة المرور',
  'account.recovery': 'طلب استعادة كلمة المرور', 'account.login': 'تسجيل دخول',
  'account.logout': 'تسجيل خروج',
  'site.activity':'إجراء على موقع العميل','integration.activity':'إجراء على ربط الخدمات',
  'team.activity':'إجراء على الفريق','task.activity':'إجراء على مهمة',
  'scanner.activity':'إجراء متعلق بمزامنة ناجز','platform.activity':'إجراء جديد داخل المنصة'
};
const clean = (value, max = 100) => String(value || '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').slice(0, max);
function eventLabel(action) {
  if (labels[action]) return labels[action];
  if (/^[\u0600-\u06ff ]{2,100}$/.test(action)) return action;
  const group = { scanner: 'مزامنة ناجز', account: 'الحساب', password_reset: 'استعادة كلمة المرور', task: 'المهام', case_market: 'فرص القضايا', profile: 'الملف الشخصي', message: 'الرسائل', office: 'المكتب', contract: 'العقود', court: 'القضايا', sandi: 'مساعد سند', registration: 'التسجيل', support: 'الدعم', client: 'بوابة العميل' }[String(action).split(/[._]/)[0]];
  return group ? `نشاط في ${group}` : 'نشاط جديد في المنصة';
}
function formatEvent(platform, event) {
  if (event.product === 'amlak' || event.action.startsWith('amlak.')) platform = 'سند لإدارة الأملاك';
  const amount = Number.isFinite(event.amount) && event.amount > 0 ? '\nالمبلغ: ' + event.amount + ' ريال' : '';
  return platform + '\n' + (clean(event.customer) || 'عميل غير مسجل') + ' — ' + eventLabel(event.action) + amount;
}
function requestAction(method, pathname) {
  if (method !== 'POST') return null;
  if (pathname === '/api/login' || pathname === '/api/auth/login') return 'account.login';
  if (pathname === '/api/register' || pathname === '/api/auth/register') return 'account.registered';
  return null;
}
function createNotifications(platform, { env = process.env, transport = fetch, clock = Date.now, autoStart = true } = {}) {
  const context = new AsyncLocalStorage();
  const dir = env.ADMIN_EVENTS_DIR;
  const enabled = env.ADMIN_TELEGRAM_ENABLED === 'true';
  let configured = enabled && Boolean(dir && env.ADMIN_TELEGRAM_BOT_TOKEN && /^-?\d+$/.test(env.ADMIN_TELEGRAM_CHAT_ID || ''));
  let busy = false, timer;
  if (configured) {try{fs.mkdirSync(dir, { recursive: true, mode: 0o700 });}catch{configured=false;console.error('Administration queue directory is unavailable.');}}
  if (enabled && !configured) console.error('Administration alerts need bot, chat and persistent queue settings.');
  function record(action, actor = {}, options = {}) {
    if (!configured || !isAllowedAction(action)) return false;
    if (action === 'whatsapp.click' && options.userGesture !== true) return false;
    try {
      // Only these fields are allowed; bodies, URLs, passwords and metadata are never serialized.
      const event = { id: randomUUID(), at: clock(), action: clean(action), customer: clean(actor.full_name || actor.name || actor.fullName), customerId: clean(actor.id, 80), attempts: 0, nextAttempt: 0 };
      if (options.product === 'amlak') event.product = 'amlak';
      if (Number.isFinite(options.amount) && options.amount > 0) event.amount = options.amount;
      const login = ['auth.login', 'account.login', 'client_login', 'login', 'amlak.login'].includes(action);
      const whatsapp = action === 'whatsapp.click';
      const key = whatsapp ? 'anonymous-whatsapp' : options.key || (login && actor.id ? 'daily-login' : null);
      const cooldown = whatsapp ? 3600000 : options.cooldownMs || (login ? 86400000 : action === 'scanner.linked' ? 3650 * 86400000 : 3600000);
      let receipt;
      if (key) {
        const digest = createHash('sha256').update(JSON.stringify([platform, event.product, action, actor.id || '', key])).digest('hex');
        receipt = path.join(dir, 'dedup-' + digest + '.json');
        if (whatsapp) {
          event.confirmedClick = true;
          event.notificationReceipt = digest;
        }
        if (fs.existsSync(receipt) && JSON.parse(fs.readFileSync(receipt, 'utf8')).until > event.at) {
          const scope = context.getStore(); if (scope) scope.recorded = true;
          return false;
        }
      }
      const files = fs.readdirSync(dir).filter(f => /^\d+-[a-f0-9-]+\.json$/.test(f));
      if (whatsapp && files.some(file => {
        const pending = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
        return pending.action === 'whatsapp.click' && pending.confirmedClick === true;
      })) return false;
      const duplicates = [];
      // Older extensions send multiple batches without a run identifier.
      // Keep one pending alert until a minute has passed without another batch.
      if (action === 'scanner.import' || action === 'amlak.scanner_import') {
        event.nextAttempt = event.at + 60000;
        for (const file of files) {
          const previous = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
          if (previous.action === action && previous.customerId === event.customerId) {
            event.at = Math.max(event.at, previous.at);
            duplicates.push(path.join(dir, file));
          }
        }
      }
      if (files.length >= 50000) throw Error('queue_full');
      const target = path.join(dir, `${event.at}-${event.id}.json`);
      const temporary = target + '.tmp';
      fs.writeFileSync(temporary, JSON.stringify(event), { mode: 0o600 });
      fs.renameSync(temporary, target);
      if (receipt) {
        fs.writeFileSync(receipt + '.tmp', JSON.stringify({ until: event.at + cooldown }), { mode: 0o600 });
        fs.renameSync(receipt + '.tmp', receipt);
      }
      for (const duplicate of duplicates) fs.unlinkSync(duplicate);
      const scope = context.getStore(); if (scope) scope.recorded = true;
      return true;
    } catch { console.error('Administration event could not be queued.'); return false; }
  }
  async function tick() {
    if (!configured || busy) return;
    busy = true;
    try {
      for (const name of fs.readdirSync(dir).filter(f => /^dedup-[a-f0-9]+\.json$/.test(f))) {
        const file = path.join(dir, name);
        if (JSON.parse(fs.readFileSync(file, 'utf8')).until <= clock()) fs.unlinkSync(file);
      }
      for (const name of fs.readdirSync(dir).filter(f => /^\d+-[a-f0-9-]+\.json$/.test(f)).sort()) {
        const file = path.join(dir, name);
        const event = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (!isAllowedAction(event.action)) {
          fs.unlinkSync(file);
          continue;
        }
        if (event.action === 'whatsapp.click' && event.confirmedClick !== true) {
          fs.unlinkSync(file);
          continue;
        }
        if (event.nextAttempt > clock()) continue;
        if (event.action === 'scanner.import' || event.action === 'amlak.scanner_import') {
          // Collapse legacy batches already waiting when this release starts.
          const duplicates = fs.readdirSync(dir).filter(f => /^\d+-[a-f0-9-]+\.json$/.test(f) && f !== name);
          for (const duplicate of duplicates) {
            const queued = JSON.parse(fs.readFileSync(path.join(dir, duplicate), 'utf8'));
            if (queued.action === event.action && queued.customerId === event.customerId) {
              fs.unlinkSync(path.join(dir, duplicate));
            }
          }
        }
        let ok = false, retryAfter = 0;
        try {
          const response = await transport(`https://api.telegram.org/bot${env.ADMIN_TELEGRAM_BOT_TOKEN}/sendMessage`, {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: env.ADMIN_TELEGRAM_CHAT_ID, text: formatEvent(platform, event), protect_content: true, link_preview_options: { is_disabled: true } })
          });
          const result = await response.json();
          ok = response.ok && result.ok === true;
          retryAfter = Math.min(86400, Math.max(0, Number(result.parameters?.retry_after) || 0)) * 1000;
        } catch { /* Keep event for retry without logging the token or personal details. */ }
        if (ok) {
          if (event.action === 'whatsapp.click' && /^[a-f0-9]{64}$/.test(event.notificationReceipt || '')) {
            const receipt = path.join(dir, 'dedup-' + event.notificationReceipt + '.json');
            fs.writeFileSync(receipt + '.tmp', JSON.stringify({until:clock()+3600000}), {mode:0o600});
            fs.renameSync(receipt + '.tmp', receipt);
          }
          fs.unlinkSync(file);
        }
        else {
          event.attempts++;
          event.nextAttempt = clock() + Math.max(retryAfter, Math.min(3600000, 5000 * 2 ** Math.min(event.attempts, 10)));
          fs.writeFileSync(file + '.tmp', JSON.stringify(event), { mode: 0o600 });
          fs.renameSync(file + '.tmp', file);
          console.error('Administration delivery failed; retry scheduled.');
        }
        break; // At most one message per tick per application.
      }
    } catch { console.error('Administration queue needs attention.'); }
    finally { busy = false; }
  }
  function observe(req, res, actor, next) {
    const scope = { recorded: false };
    res.once('finish', () => {
      if (scope.recorded) return;
      let customer; try { customer=actor(); } catch { return; }
      if(res.statusCode < 200 || res.statusCode >= 300)return;
      let action;try{action=requestAction(req.method, new URL(req.originalUrl || req.url, 'http://localhost').pathname);}catch{return;}
      if (!action) return;
      // Anonymous API noise is not treated as a known customer's activity.
      if (customer?.id) record(action, customer);
    });
    return context.run(scope, next);
  }
  function handlePublicEvent(_req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.writeHead(204);
    res.end();
  }
  if (configured && autoStart) { timer = setInterval(tick, 1500); timer.unref(); }
  return { record, observe, tick, configured, handlePublicEvent, stop: () => clearInterval(timer) };
}
module.exports = { createNotifications, formatEvent, requestAction, eventLabel, isAllowedAction };
