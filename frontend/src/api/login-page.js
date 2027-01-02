/* EDSCRIPT sign-in, password and two-step pages: one shared design. Styles: styles/login.css.
   Artwork: public/login/ – art.jpg (left), paper.jpg (right), logo.png; replace those files to use the originals. */
/** Web or mailto: addresses. While one is empty, its link shows a short notice instead. */
const LOGIN_LINKS = { talk: '', support: '', privacy: '', terms: '', help: '' };

const loginSvg = (paths, cls = '') =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const LOGIN_ICONS = {
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 7 8.5 6 8.5-6"/>',
  lock: '<rect x="4.5" y="10.5" width="15" height="10.5" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5M12 14.5v2.5"/>',
  eye: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  slash: '<path class="slash" d="m4 4 16 16"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  shield:
    '<path d="M12 2.5 4.5 5.5v6c0 4.8 3.2 8.3 7.5 10 4.3-1.7 7.5-5.2 7.5-10v-6L12 2.5Z"/><path d="m8.8 12 2.3 2.3 4.2-4.4"/>',
  bars: '<rect x="4" y="13" width="3.6" height="7" rx="1"/><rect x="10.2" y="8.5" width="3.6" height="11.5" rx="1"/><rect x="16.4" y="4" width="3.6" height="16" rx="1"/>',
  people:
    '<circle cx="8.5" cy="8.5" r="3.2"/><path d="M2.5 19.5c0-3.5 2.5-5.5 6-5.5s6 2 6 5.5M15.5 5.5a3.2 3.2 0 0 1 0 6M17 14.2c2.8.5 4.5 2.4 4.5 5.3"/>',
  growth:
    '<path d="m3.5 11 5-4.5 4 3L20 3.5M15.5 3.5H20V8"/><rect x="4" y="16" width="3" height="4.5" rx=".8"/><rect x="10.5" y="14" width="3" height="6.5" rx=".8"/><rect x="17" y="12.5" width="3" height="8" rx=".8"/>',
};
const loginLink = (key, html, cls = '') =>
  LOGIN_LINKS[key]
    ? `<a class="${cls}" href="${esc(LOGIN_LINKS[key])}">${html}</a>`
    : `<button type="button" class="${cls}" data-soon>${html}</button>`;
const loginPerk = (icon, a, b) => `<li><i>${loginSvg(LOGIN_ICONS[icon])}</i><span>${a}<br>${b}</span></li>`;
const LOGIN_SWASH =
  '<svg class="swash" viewBox="0 0 270 14" preserveAspectRatio="none" aria-hidden="true"><path d="M1 11C60 3 170 1 269 7 180 5 80 7 3 13Z"/></svg>';

/** One labelled field with its icon. attrs: the input's attributes; passwords also get the show/hide button. */
const loginField = (id, label, icon, attrs) => `<label class="ed-l" for="${id}">${label}</label>
    <div class="ed-in">${loginSvg(LOGIN_ICONS[icon])}<input id="${id}" ${attrs} required>${
      attrs.includes('type="password"')
        ? `<button type="button" class="ed-eye" aria-label="Show password">${loginSvg(LOGIN_ICONS.eye + LOGIN_ICONS.slash)}</button>`
        : ''
    }</div>`;

/** The whole page. title: [plain words, underlined word]; fields: HTML between the heading and the button. */
const loginPageHtml = ({ title, sub, msg, fields, button, tall }) => `<div class="ed">
<aside>
  <img class="ed-logo" src="/login/logo.png" alt="EDSCRIPT Career Accelerator Academy">
  <div class="ed-copy">
    <h2><em>Talk to your</em><br><span>customers.${LOGIN_SWASH}</span></h2>
    <p>A smarter way to build relationships,<br>track leads and grow — all in one place.</p>
    <ul class="ed-perks">${loginPerk('bars', 'Better', 'Pipeline')}${loginPerk('people', 'Stronger', 'Relationships')}${loginPerk('growth', 'Faster', 'Growth')}</ul>
    <ul class="ed-strip"><li>EDSCRIPT CRM</li><li>CONNECT</li><li>CONVERT</li><li>GROW</li></ul>
  </div>
</aside>
<main>
  <div class="ed-top"><span>New to EDSCRIPT?</span>${loginLink('talk', `Talk to us ${loginSvg(LOGIN_ICONS.arrow)}`, 'ed-red')}</div>
  <form id="lofAuth"${tall ? ' class="ed-tall"' : ''}>
    <div class="ed-pill">EDSCRIPT CRM</div>
    <h1>${title[0]} <span>${title[1]}${LOGIN_SWASH}</span></h1>
    ${sub ? `<p class="ed-sub">${sub}</p>` : ''}
    ${msg ? `<p class="ed-msg" role="status">${esc(msg)}</p>` : ''}
    ${fields}
    <div class="ed-err" id="lofErr" role="alert"></div>
    <button class="ed-go" type="submit">${button} ${loginSvg(LOGIN_ICONS.arrow)}</button>
    <div class="ed-safe">${loginSvg(LOGIN_ICONS.shield)}Secure login <b></b> ${loginSvg(LOGIN_ICONS.lock)}Your data stays protected</div>
    <div class="ed-help"><span>Need help accessing your account?</span>${loginLink('support', `Contact Support ${loginSvg(LOGIN_ICONS.arrow)}`, 'ed-strong')}</div>
  </form>
  <footer><span>© ${new Date().getFullYear()} EDSCRIPT. All rights reserved.</span><nav aria-label="Legal and help">${loginLink('privacy', 'Privacy')}<b></b>${loginLink('terms', 'Terms')}<b></b>${loginLink('help', 'Help Center')}</nav></footer>
</main></div>`;

/** Inter (all weights) and Source Serif 4, from Google Fonts like the rest of the CRM. */
function loginFonts() {
  if (document.getElementById('edFonts')) return;
  const l = document.createElement('link');
  l.id = 'edFonts';
  l.rel = 'stylesheet';
  l.href =
    'https://fonts.googleapis.com/css2?family=Inter:wght@100..900&family=Source+Serif+4:ital,opsz,wght@0,8..60,200..900;1,8..60,200..900&display=swap';
  document.head.appendChild(l);
}

/** Shows a page in the shared design and returns its form; sign-in.js connects it to the server. */
function showLoginFrame(page) {
  loginFonts();
  document.documentElement.removeAttribute('data-theme'); // always light; the user's theme returns after sign-in
  const root = document.getElementById('app');
  root.innerHTML = loginPageHtml(page);
  root.querySelectorAll('.ed-eye').forEach(function (eye) {
    const pw = eye.parentNode.querySelector('input');
    eye.addEventListener('click', function () {
      const show = pw.type === 'password';
      pw.type = show ? 'text' : 'password';
      eye.classList.toggle('on', show);
      eye.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
  });
  root.querySelectorAll('[data-soon]').forEach(function (b) {
    b.addEventListener('click', function () {
      toast('This link is not set up yet.');
    });
  });
  return root.querySelector('form');
}

function showLoginPage(msg, savedEmail) {
  const f = showLoginFrame({
    title: ['Welcome', 'back'],
    sub: 'Login to your CRM workspace to continue.',
    msg,
    fields: `${loginField('email', 'Work Email', 'mail', `name="email" type="email" autocomplete="username" placeholder="Enter your email address" value="${esc(savedEmail)}"`)}
    ${loginField('password', 'Password', 'lock', 'name="password" type="password" autocomplete="current-password" placeholder="Enter your password"')}
    <div class="ed-opt"><label><input id="remember" name="remember" type="checkbox" checked>Remember me</label><button type="button" class="ed-red" data-go="forgot">Forgot password?</button></div>`,
    button: 'Sign In',
  });
  if (savedEmail) f.querySelector('#password').focus({ preventScroll: true });
  return f;
}

/** Forgot password, step 1: ask for a reset code. */
function showForgotPage(msg, email) {
  return showLoginFrame({
    title: ['Reset', 'password'],
    sub: 'We will email you a 6-digit reset code.',
    msg,
    fields: `${loginField('fpe', 'Work Email', 'mail', `name="email" type="email" autocomplete="username" placeholder="Enter your email address" value="${esc(email)}"`)}
    <div class="ed-opt"><button type="button" class="ed-red" data-go="login">Back to Sign In</button></div>`,
    button: 'Send Code',
  });
}

/** Forgot password, step 2: enter the code and the new password. devCode comes only from a developer's own machine. */
function showNewPasswordPage(email, msg, devCode) {
  return showLoginFrame({
    title: ['New', 'password'],
    msg: msg + (devCode ? ` Development code: ${devCode}` : ''),
    fields: `<input type="hidden" name="email" value="${esc(email)}">
    ${loginField('rpc', '6-digit Code', 'mail', `name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="Enter the code from your email" value="${esc(devCode || '')}"`)}
    ${loginField('rpn', 'New Password', 'lock', 'name="next" type="password" autocomplete="new-password" placeholder="At least 10 characters" aria-describedby="rph"')}
    ${loginField('rpn2', 'Confirm New Password', 'lock', 'name="next2" type="password" autocomplete="new-password" placeholder="Enter it again"')}
    <p class="ed-hint" id="rph">Use three of: lower-case, upper-case, digits, symbols.</p>
    <div class="ed-opt"><button type="button" class="ed-red" data-go="resend">Resend code</button><button type="button" class="ed-red" data-go="login">Back to Sign In</button></div>`,
    button: 'Reset Password',
    tall: true, // three fields: closer spacing, so it still fits a desktop window
  });
}

/** First sign-in with a temporary password. askCurrent: the password just used is no longer known, so ask for it. */
function showChangePasswordPage(msg, askCurrent) {
  return showLoginFrame({
    title: ['New', 'password'],
    sub: 'Choose your own password to continue.',
    msg,
    fields: `${askCurrent ? loginField('lp0', 'Current Password', 'lock', 'name="current" type="password" autocomplete="current-password" placeholder="Enter your current password"') : ''}
    ${loginField('lp1', 'New Password', 'lock', 'name="next" type="password" autocomplete="new-password" placeholder="At least 10 characters" aria-describedby="lph"')}
    ${loginField('lp2', 'Confirm New Password', 'lock', 'name="next2" type="password" autocomplete="new-password" placeholder="Enter it again"')}
    <p class="ed-hint" id="lph">Use three of: lower-case, upper-case, digits, symbols.</p>`,
    button: 'Save and Continue',
    tall: true,
  });
}

const loginCodeField = (id) =>
  loginField(
    id,
    '6-digit Code',
    'shield',
    'name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="Enter the code from your app"',
  );

/** Sign-in with two-step verification on: the code from the authenticator app. */
function showCodePage(msg) {
  return showLoginFrame({
    title: ['Two-step', 'code'],
    sub: 'Open your authenticator app to get the code.',
    msg,
    fields: `${loginCodeField('lc')}
    <div class="ed-opt"><button type="button" class="ed-red" data-go="login">Back to Sign In</button></div>`,
    button: 'Verify and Sign In',
  });
}

/** Two-step setup: QR code image (may be empty), the same key as text, and the first code. */
function showTwoStepSetupPage(msg, qrSrc, secret) {
  return showLoginFrame({
    title: ['Two-step', 'setup'],
    sub: 'Scan this with your authenticator app.',
    msg,
    fields: `<div class="ed-qr">${qrSrc ? `<img src="${qrSrc}" alt="QR code for your authenticator app">` : ''}<div><span>Google Authenticator, Microsoft Authenticator or similar. Or type this key:</span><code>${esc(secret.replace(/(.{4})/g, '$1 ').trim())}</code></div></div>
    ${loginCodeField('mc')}`,
    button: 'Turn On and Continue',
    tall: true,
  });
}
