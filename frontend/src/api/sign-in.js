function signOut(msg) {
  stopLmsPolling();
  timers.forEach(clearInterval);
  timers = [];
  // drop everything the previous user could see before showing the sign-in screen
  S = null;
  S_sel = {};
  Object.keys(snap).forEach(function (k) {
    snap[k] = new Map();
  });
  snapSet = {};
  loginScreen(msg);
}
var pendingPw = null; // kept in memory only between "sign in" and the forced password change
// ---------------- sign-in screens: the pages themselves are in login-page.js; this file connects them to the server
function onSubmit(f, fn) {
  f.addEventListener(
    'submit',
    function (e) {
      e.preventDefault();
      e.stopPropagation();
      var btn = f.querySelector('button[type=submit]');
      btn.disabled = true;
      Promise.resolve(fn(Object.fromEntries(new FormData(f).entries()), document.getElementById('lofErr')))
        .catch(function (x) {
          document.getElementById('lofErr').textContent = x.message;
        })
        .then(function () {
          if (document.body.contains(btn)) btn.disabled = false;
        });
    },
    true,
  );
}
function afterAuth(stage) {
  if (stage === 'password_change' || stage === 'mfa_setup') stageScreen(stage);
  else start();
}
function loginScreen(msg, needCode, remembered) {
  var f;
  if (needCode) {
    f = showCodePage(msg);
    f.querySelector('#lc').focus({ preventScroll: true });
    f.querySelector('[data-go="login"]').addEventListener('click', function () {
      loginScreen();
    });
  } else {
    // Remember me keeps only the e-mail address on this device – never the password
    f = showLoginPage(msg, LS.get('lof_login_email') || '');
    f.querySelector('[data-go="forgot"]').addEventListener('click', function () {
      forgotPasswordScreen('', document.getElementById('email').value.trim());
    });
  }

  onSubmit(f, function (d, err) {
    err.textContent = '';
    var who = needCode ? remembered : d; // kept in memory only between the password and the code
    return req('POST', '/auth/login', { email: who.email, password: who.password, code: d.code }).then(
      function (r) {
        if (!needCode) LS.set('lof_login_email', d.remember ? String(d.email || '').trim() : null);
        if (r.mfaRequired) return loginScreen('', true, { email: d.email, password: d.password });
        pendingPw = r.stage === 'password_change' ? d.password : null;
        afterAuth(r.stage);
      },
      function (x) {
        throw !needCode && x.status === 401 ? new Error('Email or password is not correct') : x;
      },
    );
  });
}

function forgotPasswordScreen(msg, emailPrefill) {
  var f = showForgotPage(msg, emailPrefill || '');
  (emailPrefill ? f.querySelector('.ed-go') : f.querySelector('#fpe')).focus({ preventScroll: true });
  f.querySelector('[data-go="login"]').addEventListener('click', function () {
    loginScreen();
  });

  onSubmit(f, function (d, err) {
    err.textContent = '';
    var email = d.email.trim().toLowerCase();
    return req('POST', '/auth/forgot-password/request', { email: email }).then(function (res) {
      confirmResetPasswordScreen(email, '', res.devCode);
    });
  });
}

function confirmResetPasswordScreen(email, msg, devCode) {
  var f = showNewPasswordPage(
    email,
    msg ||
      'If this email has a CRM login, a 6-digit code is on its way. Check your spam folder too. No code? Ask a System Administrator.',
    devCode,
  );
  f.querySelector('#rpc').focus({ preventScroll: true });
  f.querySelector('[data-go="resend"]').addEventListener('click', function () {
    req('POST', '/auth/forgot-password/request', { email: email })
      .then(function (res) {
        confirmResetPasswordScreen(email, 'New verification code sent.', res.devCode);
      })
      .catch(function (err) {
        document.getElementById('lofErr').textContent = err.message;
      });
  });
  f.querySelector('[data-go="login"]').addEventListener('click', function () {
    loginScreen();
  });

  onSubmit(f, function (d, err) {
    err.textContent = '';
    if (d.next !== d.next2) {
      err.textContent = 'The passwords do not match';
      return;
    }
    return req('POST', '/auth/forgot-password/confirm', {
      email: d.email,
      code: d.code.trim(),
      next: d.next,
    }).then(function (res) {
      loginScreen(res.message || 'Password successfully reset! Please sign in with your new password.');
    });
  });
}
function stageScreen(stage, msg) {
  timers.forEach(clearInterval);
  if (stage === 'password_change') {
    var f = showChangePasswordPage(msg, !pendingPw);
    f.querySelector('.ed-in input').focus({ preventScroll: true });
    onSubmit(f, function (d, err) {
      err.textContent = '';
      if (d.next !== d.next2) {
        err.textContent = 'The passwords do not match';
        return;
      }
      return req('POST', '/auth/change-password', { current: pendingPw || d.current, next: d.next }).then(function (r) {
        pendingPw = null;
        afterAuth(r.stage);
      });
    });
    return;
  }
  // Two-step verification setup
  req('POST', '/auth/mfa/setup')
    .then(function (r) {
      var qrSrc = '';
      try {
        if (window.qrcode) {
          var q = window.qrcode(0, 'M');
          q.addData(r.otpauth);
          q.make();
          qrSrc = q.createDataURL(5, 8);
        }
      } catch (e) {}
      var f = showTwoStepSetupPage('', qrSrc, r.secret);
      f.querySelector('#mc').focus({ preventScroll: true });
      onSubmit(f, function (d, err) {
        err.textContent = '';
        return req('POST', '/auth/mfa/enable', { code: d.code }).then(function () {
          start();
        });
      });
    })
    .catch(function (e) {
      var f = showLoginFrame({
        title: ['Two-step', 'setup'],
        sub: '',
        msg: e.message,
        fields: '',
        button: 'Try Again',
      });
      onSubmit(f, function () {
        stageScreen(stage, msg);
      });
    });
}
