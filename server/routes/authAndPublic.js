import express from 'express';

export function createAuthAndPublicRouter(store, inertia) {
    const router = express.Router();
    const { renderInertia, inertiaRedirect } = inertia;

    function renderLandingHtml(title, bodyHtml) {
        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title} - ${store.siteSettings.brand_name}</title>
    <link rel="icon" href="/favicon.ico" />
    <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet" />
    <link rel="stylesheet" href="/landing/style.css" />
    <link rel="stylesheet" href="/landing/signup.css" />
</head>
<body class="bg-light">
    <nav class="navbar navbar-expand-lg bg-white border-bottom sticky-top py-3">
        <div class="container">
            <a class="navbar-brand d-flex align-items-center gap-2 fw-bold" href="/welcome">
                <img src="/assets/images/inomanage.png" alt="InoManage" width="32" height="32" style="border-radius:8px;object-fit:contain;" />
                <span>${store.siteSettings.brand_name}</span>
            </a>
            <div class="d-flex align-items-center gap-3">
                <a href="/features" class="text-decoration-none text-dark fw-medium small">Features</a>
                <a href="/pricing" class="text-decoration-none text-dark fw-medium small">Pricing</a>
                <a href="/reviews" class="text-decoration-none text-dark fw-medium small">Reviews</a>
                <a href="/login" class="btn btn-outline-dark btn-sm px-3">Sign In</a>
                <a href="/dashboard" class="btn btn-success btn-sm px-3 fw-semibold">Open Workspace &rarr;</a>
            </div>
        </div>
    </nav>
    ${bodyHtml}
    <footer class="border-top bg-white py-4 mt-5">
        <div class="container d-flex flex-wrap justify-content-between align-items-center text-muted small">
            <span>&copy; ${new Date().getFullYear()} ${store.siteSettings.brand_name}. Cloud Inventory & ERP Platform.</span>
            <div class="d-flex gap-3">
                <a href="/terms-and-conditions" class="text-muted text-decoration-none">Terms</a>
                <a href="/privacy-policy" class="text-muted text-decoration-none">Privacy</a>
            </div>
        </div>
    </footer>
</body>
</html>`;
    }

    router.get('/', (req, res) => {
        if (req.query.preview) {
            return res.redirect('/welcome');
        }
        if (req.currentUser) {
            if (req.currentUser.is_super_admin && !req.session?.impersonatedTeamId) {
                return res.redirect('/admin');
            }
            return res.redirect('/dashboard');
        }
        return res.redirect('/login');
    });

    router.get('/welcome', (req, res) => {
        const planCards = store.plans
            .filter((p) => p.is_active)
            .map(
                (p) => `
            <div class="col-md-4">
                <div class="card h-100 border ${p.is_popular ? 'border-success shadow' : 'border-light-subtle shadow-sm'} rounded-4 p-4">
                    <div class="d-flex justify-content-between align-items-center mb-2">
                        <h5 class="fw-bold mb-0">${p.name}</h5>
                        ${p.is_popular ? '<span class="badge bg-success">Popular</span>' : ''}
                    </div>
                    <div class="display-6 fw-bold my-3">৳${Number(p.price_monthly).toLocaleString()}<span class="fs-6 text-muted fw-normal">/mo</span></div>
                    <p class="text-muted small">${p.description}</p>
                    <ul class="list-unstyled small mb-4">${(p.features || []).map((f) => `<li class="mb-1">&#10003; ${f}</li>`).join('')}</ul>
                    <a href="/login" class="btn ${p.is_popular ? 'btn-success' : 'btn-outline-dark'} w-100 mt-auto fw-semibold">Start Workspace</a>
                </div>
            </div>`
            )
            .join('');

        res.send(
            renderLandingHtml(
                'Home',
                `
        <section class="py-5">
            <div class="container py-4">
                <div class="row align-items-center g-5">
                    <div class="col-lg-6">
                        <span class="badge bg-success-subtle text-success mb-3 px-3 py-2 rounded-pill">${store.siteSettings.hero_chip_text}</span>
                        <h1 class="display-5 fw-bold text-dark mb-3">${store.siteSettings.hero_headline}</h1>
                        <p class="lead text-muted mb-4">${store.siteSettings.hero_subtext}</p>
                        <div class="d-flex flex-wrap gap-3">
                            <a href="/dashboard" class="btn btn-success btn-lg px-4 fw-semibold">Launch Demo Workspace &rarr;</a>
                            <a href="/login" class="btn btn-outline-dark btn-lg px-4">Sign In</a>
                        </div>
                    </div>
                    <div class="col-lg-6 text-center">
                        <img src="/landing/images/inomanage-laptop-dashboard.png" alt="InoManage Dashboard" class="img-fluid rounded-4 shadow-lg" />
                    </div>
                </div>
                <div class="row g-4 mt-5">${planCards}</div>
            </div>
        </section>`
            )
        );
    });

    router.get('/features', (req, res) => {
        res.send(
            renderLandingHtml(
                'Features',
                `<div class="container py-5"><h1 class="fw-bold mb-4">Platform Features</h1><div class="row g-4"><div class="col-md-6"><img src="/landing/images/features-laptop-dashboard-plant.png" class="img-fluid rounded-4 shadow" alt="Features" /></div><div class="col-md-6"><ul class="list-group list-group-flush fs-6"><li class="list-group-item bg-transparent">Multi-Warehouse Stock & Barcode Terminal</li><li class="list-group-item bg-transparent">Fast POS Billing & Thermal Slip Printing</li><li class="list-group-item bg-transparent">Sales, Quotations, Delivery Challans & Returns</li><li class="list-group-item bg-transparent">Procurement, Vendor Dues & Batch Tracking</li><li class="list-group-item bg-transparent">Double-Entry Accounting, Trial Balance, P&L & Balance Sheet</li><li class="list-group-item bg-transparent">Service Workshop, Project Costing & HR Payroll</li></ul></div></div></div>`
            )
        );
    });

    router.get('/pricing', (req, res) => res.redirect('/welcome'));
    router.get('/reviews', (req, res) => {
        res.send(
            renderLandingHtml(
                'Reviews',
                `<div class="container py-5"><h1 class="fw-bold mb-4">Customer Reviews</h1><div class="row g-4"><div class="col-md-4"><div class="card p-4 rounded-4 shadow-sm h-100"><p class="mb-3">"InoManage unified our 4 warehouses and POS outlets in Dhaka within days."</p><strong>— Apex Logistics Team</strong></div></div><div class="col-md-4"><div class="card p-4 rounded-4 shadow-sm h-100"><p class="mb-3">"Automated double-entry accounting saves our finance team 15 hours every week."</p><strong>— Grameen Digital</strong></div></div><div class="col-md-4"><div class="card p-4 rounded-4 shadow-sm h-100"><p class="mb-3">"Serial tracking and warranty management eliminated RMA disputes."</p><strong>— Bengal Cloud Systems</strong></div></div></div></div>`
            )
        );
    });
    router.get(['/terms-and-conditions', '/terms'], (req, res) => {
        res.send(renderLandingHtml('Terms & Conditions', `<div class="container py-5"><h1 class="fw-bold mb-3">Terms & Conditions</h1><p>${store.siteSettings.terms_content}</p></div>`));
    });
    router.get(['/privacy-policy', '/privacy'], (req, res) => {
        res.send(renderLandingHtml('Privacy Policy', `<div class="container py-5"><h1 class="fw-bold mb-3">Privacy Policy</h1><p>${store.siteSettings.privacy_content}</p></div>`));
    });

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function normalizePhone(input) {
        const digits = String(input || '').replace(/\D/g, '');
        if (!digits) return '';
        if (digits.startsWith('880') && digits.length >= 13) {
            return '0' + digits.slice(3);
        }
        if (digits.startsWith('1') && digits.length === 10) {
            return '0' + digits;
        }
        return digits;
    }

    function findUserByIdentifier(identifier) {
        const raw = String(identifier || '').trim();
        if (!raw) return null;
        const lower = raw.toLowerCase();
        const phoneNorm = normalizePhone(raw);
        return (
            store.users.find((u) => u.email && u.email.toLowerCase() === lower) ||
            (phoneNorm ? store.users.find((u) => u.phone && normalizePhone(u.phone) === phoneNorm) : null) ||
            store.users.find((u) => u.name && u.name.toLowerCase() === lower) ||
            null
        );
    }

    function establishUserSession(req, res, user) {
        if (req.sessionId && store.sessions.has(req.sessionId)) {
            store.sessions.delete(req.sessionId);
        }
        const sid = `sid_${Date.now()}_${Math.random().toString(36).slice(2)}`;
        store.sessions.set(sid, { userId: user.id, impersonatedTeamId: null, isAutoSession: false });
        if (!user.is_super_admin) {
            store.siteSettings.last_active_user_id = user.id;
        }
        const cookieOpts = req.cookieOptions || { httpOnly: true, path: '/', sameSite: 'lax' };
        const { maxAge: _omitMaxAge, ...clearOpts } = cookieOpts;
        res.clearCookie('logged_out', clearOpts);
        res.cookie('inomanage_sid', sid, cookieOpts);
        store.persist();
    }

    function renderAuthShell(title, innerHtml) {
        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title)} | ${escapeHtml(store.siteSettings.brand_name)}</title>
    <link rel="icon" href="/favicon.ico" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
    <link rel="stylesheet" href="/landing/style.css" />
    <link rel="stylesheet" href="/landing/signup.css" />
    <style>
      .pw-field { position: relative; display: flex; align-items: center; margin: 0 0 16px; }
      .pw-field input { margin: 0 !important; padding-right: 64px !important; }
      .pw-toggle { position: absolute; right: 10px; background: transparent; border: 0; color: #087D61; font-size: 12px; font-weight: 700; cursor: pointer; padding: 4px 6px; }
      .pw-toggle:hover { color: #055D47; }
      .demo-creds-box { margin-top: 14px; padding: 12px; border: 1px solid #E1E7EF; border-radius: 12px; background: #F8FAFC; font-size: 12px; color: #475569; }
      .demo-creds-title { font-weight: 700; color: #1E293B; margin-bottom: 6px; font-size: 12px; }
      .demo-cred-row { display: flex; justify-content: space-between; gap: 8px; padding: 3px 0; flex-wrap: wrap; }
      .demo-cred-row code { background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 6px; padding: 1px 6px; color: #0F172A; font-size: 11px; }
    </style>
</head>
<body class="signup-page">
<div class="signup-page-wrapper">
  <div class="signup-layout signin-layout">
    <section class="signup-card">
      ${innerHtml}
    </section>
  </div>
</div>
<script>
document.querySelectorAll('[data-pw-toggle]').forEach(function(btn) {
  btn.addEventListener('click', function() {
    var input = document.getElementById(btn.getAttribute('data-pw-toggle'));
    if (!input) return;
    var show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.textContent = show ? 'Hide' : 'Show';
  });
});
</script>
</body>
</html>`;
    }

    router.get('/login', (req, res) => {
        const errMsg = req.query.error ? 'Invalid email, phone, or password. Please check the credentials below or create an account.' : '';
        const statusMsg =
            req.query.status === 'reset'
                ? 'Password updated! You can now sign in with your new password.'
                : '';
        const prefillEmail = req.query.email !== undefined ? String(req.query.email) : 'admin@inoodex.com';
        const prefillPassword = req.query.email !== undefined ? '' : 'admin12345';

        res.send(
            renderAuthShell(
                'Sign In',
                `
      <header class="signup-heading">
        <h1 id="signin-title">Welcome back</h1>
        <p>Sign in to your ${escapeHtml(store.siteSettings.brand_name)} account</p>
      </header>
      ${statusMsg ? `<p class="signup-status-in-card" role="status">${escapeHtml(statusMsg)}</p>` : ''}
      ${errMsg ? `<p class="signup-error-in-card" role="alert">${escapeHtml(errMsg)}</p>` : ''}
      <form class="auth-form" method="POST" action="/login">
        <label for="email">Email or Mobile Number</label>
        <input id="email" name="email" type="text" value="${escapeHtml(prefillEmail)}" placeholder="enter email or mobile number" autocomplete="username" required />
        <label for="password">Password</label>
        <div class="pw-field">
          <input id="password" name="password" type="password" value="${escapeHtml(prefillPassword)}" placeholder="Enter your password" autocomplete="current-password" required />
          <button type="button" class="pw-toggle" data-pw-toggle="password" aria-label="Toggle password visibility">Show</button>
        </div>
        <a class="auth-forgot" href="/forgot-password">Forgot password?</a>
        <button type="submit" class="signup-submit">Sign In <span aria-hidden="true">&rarr;</span></button>
      </form>
      <div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;">
        <form method="POST" action="/login" style="flex:1;min-width:140px;">
          <input type="hidden" name="email" value="admin@inoodex.com" />
          <input type="hidden" name="password" value="admin12345" />
          <button type="submit" class="signup-submit" style="background:#4f46e5;font-size:12px;padding:9px;min-height:38px;">Demo Tenant Owner</button>
        </form>
        <form method="POST" action="/login" style="flex:1;min-width:140px;">
          <input type="hidden" name="email" value="hello@inoodex.com" />
          <input type="hidden" name="password" value="hello@inoodex.com" />
          <button type="submit" class="signup-submit" style="background:#b45309;font-size:12px;padding:9px;min-height:38px;">Super Admin Mode</button>
        </form>
      </div>
      <div class="demo-creds-box">
        <div class="demo-creds-title">Available Demo Accounts</div>
        <div class="demo-cred-row"><span>Tenant Owner:</span><span><code>admin@inoodex.com</code> / <code>admin12345</code></span></div>
        <div class="demo-cred-row"><span>Super Admin:</span><span><code>hello@inoodex.com</code> / <code>hello@inoodex.com</code></span></div>
        <div class="demo-cred-row"><span>Manager:</span><span><code>rafiq@apextech.com.bd</code> / <code>password</code></span></div>
      </div>
      <div class="signup-signin">New to ${escapeHtml(store.siteSettings.brand_name)}? <a href="/register">Create an account <span aria-hidden="true">&rarr;</span></a></div>
      <div style="text-align:center;margin-top:10px;font-size:12px;"><a href="/welcome" style="color:#64748B;text-decoration:none;">&larr; Back to Landing Page</a></div>`
            )
        );
    });

    router.post('/login', (req, res) => {
        const emailInput = String(req.body.email || '').trim();
        const rawPassword = String(req.body.password || '');
        const user = findUserByIdentifier(emailInput);

        if (!user || (user.password !== rawPassword && user.password !== rawPassword.trim())) {
            return res.redirect(`/login?error=1&email=${encodeURIComponent(emailInput)}`);
        }

        establishUserSession(req, res, user);
        return res.redirect(user.is_super_admin ? '/admin' : '/dashboard');
    });

    router.get('/register', (req, res) => {
        const errMsg = req.query.error ? String(req.query.error) : '';
        res.send(
            renderAuthShell(
                'Create Account',
                `
      <header class="signup-heading">
        <h1 id="signup-title">Create your account</h1>
        <p>Get started with a 14-day free trial, no credit card required</p>
      </header>
      ${errMsg ? `<p class="signup-error-in-card" role="alert">${escapeHtml(errMsg)}</p>` : ''}
      <form class="auth-form" method="POST" action="/register">
        <label for="name">Full Name</label>
        <input id="name" name="name" type="text" placeholder="Enter your full name" autocomplete="name" required autofocus />
        <label for="email">Email Address</label>
        <input id="email" name="email" type="email" placeholder="Enter your email address" autocomplete="username" required />
        <label for="phone">Phone Number</label>
        <input id="phone" name="phone" type="tel" placeholder="01XXXXXXXXX" autocomplete="tel" required />
        <label for="password">Password</label>
        <div class="pw-field">
          <input id="password" name="password" type="password" placeholder="At least 6 characters" autocomplete="new-password" minlength="6" required />
          <button type="button" class="pw-toggle" data-pw-toggle="password" aria-label="Toggle password visibility">Show</button>
        </div>
        <label for="password_confirmation">Confirm Password</label>
        <div class="pw-field">
          <input id="password_confirmation" name="password_confirmation" type="password" placeholder="Re-enter password" autocomplete="new-password" minlength="6" required />
          <button type="button" class="pw-toggle" data-pw-toggle="password_confirmation" aria-label="Toggle confirm password visibility">Show</button>
        </div>
        <button type="submit" class="signup-submit">Create Free Account <span aria-hidden="true">&rarr;</span></button>
      </form>
      <div class="signup-signin">Already have an account? <a href="/login">Sign In <span aria-hidden="true">&rarr;</span></a></div>`
            )
        );
    });

    router.post('/register', (req, res) => {
        const name = String(req.body.name || '').trim();
        const email = String(req.body.email || '').trim().toLowerCase();
        const phone = normalizePhone(req.body.phone || '');
        const password = String(req.body.password || '');
        const confirmation = String(req.body.password_confirmation || '');

        if (!name || !email || !password) {
            return res.redirect('/register?error=' + encodeURIComponent('Please fill in all required fields.'));
        }
        if (password.length < 6) {
            return res.redirect('/register?error=' + encodeURIComponent('Password must be at least 6 characters.'));
        }
        if (confirmation && password !== confirmation) {
            return res.redirect('/register?error=' + encodeURIComponent('Password confirmation does not match.'));
        }
        if (store.users.some((u) => u.email.toLowerCase() === email)) {
            return res.redirect('/register?error=' + encodeURIComponent('An account with this email already exists. Please sign in.'));
        }

        const userId = store.genId();
        const teamId = store.genId();
        const plan = store.plans[0];
        const newTeam = {
            id: teamId,
            user_id: userId,
            name: `${name}'s Workspace`,
            personal_team: false,
            status: 'active',
            currency_symbol: '৳',
            currency_code: 'BDT',
            company_phone: phone || String(req.body.phone || ''),
            company_email: email,
            company_address: 'Dhaka, Bangladesh',
            tax_id: '',
            invoice_footer: `Thank you for doing business with ${name}'s Workspace.`,
            logo_path: null,
            subscription: {
                id: store.genId(),
                team_id: teamId,
                plan_id: plan?.id || 1,
                plan: plan || null,
                status: 'trialing',
                billing_cycle: 'monthly',
                days_remaining: 14,
            },
        };
        store.teams.push(newTeam);

        const newUser = {
            id: userId,
            name,
            email,
            phone: phone || String(req.body.phone || ''),
            password,
            is_super_admin: false,
            current_team_id: teamId,
            team_ids: [teamId],
            owned_team_ids: [teamId],
            role: 'Owner',
            warehouse_id: null,
        };
        store.users.push(newUser);

        establishUserSession(req, res, newUser);
        return res.redirect('/dashboard');
    });

    router.get('/forgot-password', (req, res) => {
        const errMsg = req.query.error ? String(req.query.error) : '';
        res.send(
            renderAuthShell(
                'Reset Password',
                `
      <header class="signup-heading">
        <h1 id="forgot-title">Reset your password</h1>
        <p>Enter your registered email or mobile number and choose a new password</p>
      </header>
      ${errMsg ? `<p class="signup-error-in-card" role="alert">${escapeHtml(errMsg)}</p>` : ''}
      <form class="auth-form" method="POST" action="/forgot-password">
        <label for="email">Email or Mobile Number</label>
        <input id="email" name="email" type="text" placeholder="admin@inoodex.com" autocomplete="username" required autofocus />
        <label for="password">New Password</label>
        <div class="pw-field">
          <input id="password" name="password" type="password" placeholder="At least 6 characters" autocomplete="new-password" minlength="6" required />
          <button type="button" class="pw-toggle" data-pw-toggle="password" aria-label="Toggle password visibility">Show</button>
        </div>
        <button type="submit" class="signup-submit">Update Password <span aria-hidden="true">&rarr;</span></button>
      </form>
      <div class="signup-signin"><a href="/login">&larr; Back to Sign In</a></div>`
            )
        );
    });

    router.post('/forgot-password', (req, res) => {
        const emailInput = String(req.body.email || '').trim();
        const newPassword = String(req.body.password || '');
        const user = findUserByIdentifier(emailInput);

        if (!user) {
            return res.redirect('/forgot-password?error=' + encodeURIComponent('No account found for that email or mobile number.'));
        }
        if (newPassword.length < 6) {
            return res.redirect('/forgot-password?error=' + encodeURIComponent('Password must be at least 6 characters.'));
        }

        user.password = newPassword;
        store.persist();
        return res.redirect('/login?status=reset&email=' + encodeURIComponent(user.email));
    });

    router.post('/logout', (req, res) => {
        if (req.sessionId) {
            store.sessions.delete(req.sessionId);
        }
        store.persist();
        const cookieOpts = req.cookieOptions || { httpOnly: true, path: '/', sameSite: 'lax' };
        const { maxAge: _omitMaxAge, ...clearOpts } = cookieOpts;
        res.clearCookie('inomanage_sid', clearOpts);
        res.cookie('logged_out', '1', cookieOpts);
        if (req.headers['x-inertia']) {
            res.setHeader('X-Inertia-Location', '/login');
            return res.status(409).send('');
        }
        return res.redirect('/login');
    });

    router.put('/current-team', (req, res) => {
        const teamId = Number(req.body.team_id);
        const canAccess =
            req.currentUser &&
            (req.currentUser.is_super_admin || (req.currentUser.team_ids || []).includes(teamId)) &&
            store.teams.some((t) => t.id === teamId);
        if (canAccess) {
            req.currentUser.current_team_id = teamId;
            if (req.sessionId && store.sessions.has(req.sessionId)) {
                store.sessions.get(req.sessionId).impersonatedTeamId = null;
            } else if (req.session) {
                req.session.impersonatedTeamId = null;
            }
            store.persist();
        }
        return inertiaRedirect(req, res, '/dashboard', { success: 'Switched workspace.' });
    });

    router.get('/user/profile', (req, res) => {
        return renderInertia(req, res, 'Profile/Show', {
            status: null,
            sessions: [
                {
                    agent: { is_desktop: true, platform: 'Linux', browser: 'Chrome' },
                    ip_address: req.ip || '127.0.0.1',
                    is_current_device: true,
                    last_active: 'Just now',
                },
            ],
        });
    });

    router.put('/user/profile-information', (req, res) => {
        if (req.currentUser) {
            if (req.body.name) req.currentUser.name = String(req.body.name);
            if (req.body.email) req.currentUser.email = String(req.body.email);
            store.persist();
        }
        return inertiaRedirect(req, res, '/user/profile', { success: 'Profile updated successfully.' });
    });

    router.put('/user/password', (req, res) => {
        if (req.currentUser && req.body.password) {
            req.currentUser.password = String(req.body.password);
            store.persist();
        }
        return inertiaRedirect(req, res, '/user/profile', { success: 'Password updated successfully.' });
    });

    return router;
}
