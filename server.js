require('dotenv').config();
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const { DatabaseSync } = require('node:sqlite');
const path = require('path');

const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-secret-change-me';

const db = new DatabaseSync(path.join(__dirname, 'elevaschool.db'));
db.exec('PRAGMA journal_mode = WAL');

// ═══════ Schema ═══════
db.exec(`
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT DEFAULT 'admin',
  display_name TEXT,
  active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS teachers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  subject TEXT,
  notes TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS courses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  level TEXT NOT NULL,
  icon TEXT DEFAULT '📚',
  description TEXT,
  price INTEGER DEFAULT 0,
  teacher_percent INTEGER DEFAULT 0,
  teacher_id INTEGER,
  tags TEXT,
  active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  level TEXT NOT NULL,
  grade TEXT NOT NULL,
  course_id INTEGER,
  course_title TEXT,
  teacher_id INTEGER,
  price INTEGER DEFAULT 0,
  teacher_percent INTEGER DEFAULT 0,
  notes TEXT,
  status TEXT DEFAULT 'جديد',
  created_by INTEGER,
  created_by_name TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`);

// ═══════ Migrations (للبيانات الموجودة) ═══════
function columnExists(table, column) {
  try {
    return db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column);
  } catch { return false; }
}
function addColumn(table, column, defn) {
  if (!columnExists(table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${defn}`);
}
addColumn('admins', 'role', "TEXT DEFAULT 'admin'");
addColumn('admins', 'display_name', 'TEXT');
addColumn('admins', 'active', 'INTEGER DEFAULT 1');
addColumn('registrations', 'teacher_id', 'INTEGER');
addColumn('registrations', 'price', 'INTEGER DEFAULT 0');
addColumn('registrations', 'teacher_percent', 'INTEGER DEFAULT 0');
addColumn('registrations', 'created_by', 'INTEGER');
addColumn('registrations', 'created_by_name', 'TEXT');

db.exec("UPDATE admins SET role='admin' WHERE role IS NULL OR role=''");
db.exec("UPDATE admins SET active=1 WHERE active IS NULL");
db.exec("UPDATE admins SET display_name=username WHERE display_name IS NULL OR display_name=''");

// ═══════ Seed ═══════
if (db.prepare('SELECT COUNT(*) as c FROM admins').get().c === 0) {
  db.prepare('INSERT INTO admins (username, password_hash, role, display_name) VALUES (?, ?, ?, ?)')
    .run('admin', bcrypt.hashSync('admin123', 10), 'admin', 'المدير العام');
  console.log('👤 حساب افتراضي: admin / admin123');
}

if (db.prepare('SELECT COUNT(*) as c FROM courses').get().c === 0) {
  const ins = db.prepare('INSERT INTO courses (title, level, icon, description, price, teacher_percent, tags) VALUES (?, ?, ?, ?, ?, ?, ?)');
  ins.run('دورة دعم', 'الابتدائي', '📚', 'دعم دراسي شامل لتلاميذ الابتدائي في جميع المواد الأساسية مع متابعة فردية.', 0, 0, 'رياضيات,لغة عربية,فرنسية');
  ins.run('دورة تثبيت الحروف', 'الابتدائي', '✏️', 'برنامج خاص لتثبيت الحروف والقراءة والكتابة للسنة الأولى والثانية ابتدائي.', 0, 0, 'قراءة,كتابة,أساسيات');
  ins.run('دورة تقوية', 'الكل', '💪', 'تقوية شاملة في المواد الأساسية لكل الأطوار.', 0, 0, 'رياضيات,فيزياء,لغات');
  ins.run('دورة تحضير للبيم', 'المتوسط', '🎯', 'تحضير مكثف لشهادة التعليم المتوسط (BEM).', 0, 0, 'BEM,مراجعة,امتحانات');
  ins.run('دورة تحضير للباك', 'الثانوي', '🏆', 'تحضير متكامل لشهادة البكالوريا (BAC).', 0, 0, 'BAC,مراجعة,شعبات');
}

// ═══════ Middleware ═══════
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(session({
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  proxy: true,
  cookie: { maxAge: 1000 * 60 * 60 * 8, httpOnly: true, sameSite: 'lax' }
}));
app.use(express.static(path.join(__dirname, 'public')));

function requireAuth(req, res, next) {
  if (req.session && req.session.adminId) return next();
  res.status(401).json({ error: 'غير مصرح' });
}
function requireAdmin(req, res, next) {
  if (req.session && req.session.role === 'admin') return next();
  res.status(403).json({ error: 'هذه الصلاحية للمدير فقط' });
}

// ═══════ Public API ═══════
app.get('/api/courses', (req, res) => {
  const rows = db.prepare('SELECT * FROM courses WHERE active = 1 ORDER BY id').all();
  res.json(rows.map(r => ({ ...r, tags: r.tags ? r.tags.split(',') : [] })));
});

app.post('/api/register', (req, res) => {
  const { fullName, phone, email, level, grade, course, notes } = req.body;
  if (!fullName || !phone || !level || !grade || !course) return res.status(400).json({ error: 'حقول ناقصة' });
  const c = db.prepare('SELECT id, title, teacher_id, price, teacher_percent FROM courses WHERE title = ?').get(course);
  db.prepare(`INSERT INTO registrations 
    (full_name, phone, email, level, grade, course_id, course_title, teacher_id, price, teacher_percent, notes, created_by_name)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(fullName, phone, email||'', level, grade, c?c.id:null, course,
         c?c.teacher_id:null, c?c.price:0, c?c.teacher_percent:0,
         notes||'', '🌐 تسجيل عبر الموقع');
  res.json({ ok: true });
});

// ═══════ Auth ═══════
app.post('/api/admin/login', (req, res) => {
  const { username, password } = req.body;
  const user = db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'بيانات الدخول غير صحيحة' });
  }
  if (!user.active) return res.status(403).json({ error: 'الحساب معطّل — اتصل بالمدير' });
  req.session.adminId = user.id;
  req.session.username = user.username;
  req.session.role = user.role || 'employee';
  req.session.displayName = user.display_name || user.username;
  res.json({ ok: true, username: user.username, role: req.session.role, display_name: req.session.displayName });
});

app.post('/api/admin/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));

app.get('/api/admin/me', requireAuth, (req, res) => {
  res.json({ id: req.session.adminId, username: req.session.username, role: req.session.role, display_name: req.session.displayName });
});

// ═══════ Users Management (Admin only) ═══════
app.get('/api/admin/users', requireAdmin, (req, res) => {
  const rows = db.prepare('SELECT id, username, role, display_name, active, created_at FROM admins ORDER BY id').all();
  res.json(rows);
});

app.post('/api/admin/users', requireAdmin, (req, res) => {
  const { username, password, role, display_name } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'اسم المستخدم وكلمة المرور مطلوبان' });
  if (password.length < 6) return res.status(400).json({ error: 'كلمة المرور 6 أحرف على الأقل' });
  if (!['admin', 'employee'].includes(role)) return res.status(400).json({ error: 'دور غير صالح' });
  try {
    const info = db.prepare('INSERT INTO admins (username, password_hash, role, display_name, active) VALUES (?, ?, ?, ?, 1)')
      .run(username, bcrypt.hashSync(password, 10), role, display_name || username);
    res.json({ ok: true, id: Number(info.lastInsertRowid) });
  } catch (e) {
    res.status(400).json({ error: 'اسم المستخدم موجود بالفعل' });
  }
});

app.put('/api/admin/users/:id', requireAdmin, (req, res) => {
  const { username, password, role, display_name, active } = req.body;
  const id = req.params.id;
  const user = db.prepare('SELECT * FROM admins WHERE id=?').get(id);
  if (!user) return res.status(404).json({ error: 'المستخدم غير موجود' });
  // منع المدير من تعطيل/حذف نفسه
  if (id == req.session.adminId && (role !== 'admin' || !active)) {
    return res.status(400).json({ error: 'لا يمكنك تغيير دورك أو تعطيل حسابك' });
  }
  if (password && password.length >= 6) {
    db.prepare('UPDATE admins SET username=?, display_name=?, role=?, active=?, password_hash=? WHERE id=?')
      .run(username, display_name||username, role, active?1:0, bcrypt.hashSync(password, 10), id);
  } else {
    db.prepare('UPDATE admins SET username=?, display_name=?, role=?, active=? WHERE id=?')
      .run(username, display_name||username, role, active?1:0, id);
  }
  res.json({ ok: true });
});

app.delete('/api/admin/users/:id', requireAdmin, (req, res) => {
  if (req.params.id == req.session.adminId) return res.status(400).json({ error: 'لا يمكنك حذف حسابك' });
  db.prepare('DELETE FROM admins WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

// ═══════ Courses ═══════
app.get('/api/admin/courses', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM courses ORDER BY id').all();
  res.json(rows.map(r => ({ ...r, tags: r.tags ? r.tags.split(',') : [] })));
});

app.post('/api/admin/courses', requireAdmin, (req, res) => {
  const { title, level, icon, description, price, teacher_percent, tags, teacher_id } = req.body;
  if (!title || !level) return res.status(400).json({ error: 'حقول ناقصة' });
  const info = db.prepare(`INSERT INTO courses (title, level, icon, description, price, teacher_percent, tags, teacher_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(title, level, icon||'📚', description||'', Number(price)||0, Number(teacher_percent)||0, tags||'', teacher_id||null);
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});

app.put('/api/admin/courses/:id', requireAdmin, (req, res) => {
  const { title, level, icon, description, price, teacher_percent, tags, teacher_id, active } = req.body;
  db.prepare(`UPDATE courses SET title=?, level=?, icon=?, description=?, price=?, teacher_percent=?, tags=?, teacher_id=?, active=? WHERE id=?`)
    .run(title, level, icon, description, Number(price)||0, Number(teacher_percent)||0, tags, teacher_id||null, active?1:0, req.params.id);
  res.json({ ok: true });
});

app.delete('/api/admin/courses/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM courses WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

// ═══════ Teachers ═══════
app.get('/api/admin/teachers', requireAuth, (req, res) => {
  res.json(db.prepare('SELECT * FROM teachers ORDER BY id').all());
});

app.post('/api/admin/teachers', requireAdmin, (req, res) => {
  const { name, phone, email, subject, notes } = req.body;
  if (!name) return res.status(400).json({ error: 'الاسم مطلوب' });
  const info = db.prepare('INSERT INTO teachers (name, phone, email, subject, notes) VALUES (?, ?, ?, ?, ?)')
    .run(name, phone||'', email||'', subject||'', notes||'');
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});

app.put('/api/admin/teachers/:id', requireAdmin, (req, res) => {
  const { name, phone, email, subject, notes } = req.body;
  db.prepare('UPDATE teachers SET name=?, phone=?, email=?, subject=?, notes=? WHERE id=?')
    .run(name, phone||'', email||'', subject||'', notes||'', req.params.id);
  res.json({ ok: true });
});

app.delete('/api/admin/teachers/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM teachers WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

// ═══════ Registrations ═══════
// قائمة: المدير يرى الكل — الموظف يرى تسجيلاته فقط
app.get('/api/admin/registrations', requireAuth, (req, res) => {
  const rows = req.session.role === 'admin'
    ? db.prepare('SELECT * FROM registrations ORDER BY id DESC').all()
    : db.prepare('SELECT * FROM registrations WHERE created_by = ? ORDER BY id DESC').all(req.session.adminId);
  res.json(rows);
});

// إنشاء تسجيل جديد (admin + employee)
app.post('/api/admin/registrations', requireAuth, (req, res) => {
  const { fullName, phone, email, level, grade, course_id, teacher_id, price, teacher_percent, notes, status } = req.body;
  if (!fullName || !phone || !level || !grade || !course_id) return res.status(400).json({ error: 'حقول ناقصة' });
  const c = db.prepare('SELECT title FROM courses WHERE id=?').get(course_id);
  const info = db.prepare(`INSERT INTO registrations 
    (full_name, phone, email, level, grade, course_id, course_title, teacher_id, price, teacher_percent, notes, status, created_by, created_by_name)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(fullName, phone, email||'', level, grade, course_id, c?c.title:'',
         teacher_id||null, Number(price)||0, Number(teacher_percent)||0,
         notes||'', status||'جديد',
         req.session.adminId, req.session.displayName);
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});

// تعديل: المدير يستطيع تعديل الكل — الموظف تسجيلاته فقط
app.put('/api/admin/registrations/:id', requireAuth, (req, res) => {
  const row = db.prepare('SELECT * FROM registrations WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'غير موجود' });
  if (req.session.role !== 'admin' && row.created_by !== req.session.adminId) {
    return res.status(403).json({ error: 'لا يمكنك تعديل هذا التسجيل' });
  }
  const { fullName, phone, email, level, grade, course_id, teacher_id, price, teacher_percent, notes, status } = req.body;
  const c = course_id ? db.prepare('SELECT title FROM courses WHERE id=?').get(course_id) : null;
  db.prepare(`UPDATE registrations SET 
    full_name=?, phone=?, email=?, level=?, grade=?, 
    course_id=?, course_title=?, teacher_id=?, price=?, teacher_percent=?, 
    notes=?, status=? WHERE id=?`)
    .run(fullName, phone, email||'', level, grade,
         course_id||null, c?c.title:row.course_title,
         teacher_id||null, Number(price)||0, Number(teacher_percent)||0,
         notes||'', status||row.status, req.params.id);
  res.json({ ok: true });
});

app.delete('/api/admin/registrations/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM registrations WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

app.get('/api/admin/registrations/export', requireAuth, (req, res) => {
  const rows = req.session.role === 'admin'
    ? db.prepare('SELECT * FROM registrations ORDER BY id DESC').all()
    : db.prepare('SELECT * FROM registrations WHERE created_by=? ORDER BY id DESC').all(req.session.adminId);
  const headers = ['ID','الاسم','الهاتف','البريد','الطور','السنة','الدورة','السعر','نسبة الأستاذ','نصيب الأستاذ','الحالة','سجّله','التاريخ'];
  const lines = [headers.join(',')];
  for (const r of rows) {
    const ts = ((r.price||0) * (r.teacher_percent||0) / 100);
    lines.push([r.id, r.full_name, r.phone, r.email, r.level, r.grade, r.course_title,
      r.price||0, r.teacher_percent||0, ts, r.status, r.created_by_name||'', r.created_at]
      .map(v => `"${String(v ?? '').replace(/"/g,'""')}"`).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="registrations.csv"');
  res.send('\uFEFF' + lines.join('\n'));
});

// ═══════ Stats ═══════
app.get('/api/admin/stats', requireAuth, (req, res) => {
  const isAdmin = req.session.role === 'admin';
  const uid = req.session.adminId;
  const q = (sql) => isAdmin ? db.prepare(sql).get() : db.prepare(sql.replace('FROM registrations', 'FROM registrations WHERE created_by=' + uid)).get();

  const totalRegs = q('SELECT COUNT(*) c FROM registrations').c;
  const pending = q("SELECT COUNT(*) c FROM registrations WHERE status='جديد'").c;
  const confirmed = q("SELECT COUNT(*) c FROM registrations WHERE status='مؤكد'").c;
  const students = q('SELECT COUNT(DISTINCT phone) c FROM registrations').c;

  const where = isAdmin ? '' : ' WHERE r.created_by=' + uid;
  const rows = db.prepare(`
    SELECT r.*, c.title as ctitle, c.price as cprice, c.teacher_percent as cpct, t.name as tname,
           (r.price * r.teacher_percent / 100) as tshare
    FROM registrations r
    LEFT JOIN courses c ON r.course_id = c.id
    LEFT JOIN teachers t ON r.teacher_id = t.id
    ${where}
  `).all();

  let revenue = 0, teacherShare = 0;
  const perCourse = {};
  const perTeacher = {};
  for (const r of rows) {
    const rv = r.price || 0;
    const ts = rv * (r.teacher_percent || 0) / 100;
    revenue += rv; teacherShare += ts;
    const key = r.course_title || 'غير محدد';
    if (!perCourse[key]) perCourse[key] = { title: key, count: 0, revenue: 0, teacherShare: 0 };
    perCourse[key].count++; perCourse[key].revenue += rv; perCourse[key].teacherShare += ts;
    const tKey = r.tname || 'بدون أستاذ';
    if (!perTeacher[tKey]) perTeacher[tKey] = { name: tKey, count: 0, revenue: 0, teacherShare: 0 };
    perTeacher[tKey].count++; perTeacher[tKey].revenue += rv; perTeacher[tKey].teacherShare += ts;
  }

  res.json({
    totalRegs, pending, confirmed, students,
    revenue, teacherShare, netRevenue: revenue - teacherShare,
    coursesCount: db.prepare('SELECT COUNT(*) c FROM courses WHERE active=1').get().c,
    perCourse: Object.values(perCourse).sort((a,b)=>b.revenue-a.revenue),
    perTeacher: Object.values(perTeacher).sort((a,b)=>b.revenue-a.revenue)
  });
});

// ═══════ Change own password ═══════
app.post('/api/admin/change-password', requireAuth, (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!newPassword || newPassword.length < 6) return res.status(400).json({ error: 'كلمة المرور 6 أحرف على الأقل' });
  const admin = db.prepare('SELECT * FROM admins WHERE id=?').get(req.session.adminId);
  if (!admin || !bcrypt.compareSync(currentPassword, admin.password_hash)) {
    return res.status(401).json({ error: 'كلمة المرور الحالية غير صحيحة' });
  }
  db.prepare('UPDATE admins SET password_hash=? WHERE id=?').run(bcrypt.hashSync(newPassword, 10), admin.id);
  res.json({ ok: true });
});

app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

app.listen(PORT, () => console.log(`✅ ElevaSchool → http://localhost:${PORT}`));