#!/usr/bin/env node
/**
 * 羽球局主 · CourtFlow 自动化体检与门禁脚本（纯监理工具，零业务代码、零外部依赖）
 * 用法：node scripts/verify-project.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const ROOT = process.cwd();
const errors = [];
const warnings = [];
const passes = [];

function check(ok, msg, isWarn = false) {
  if (ok) {
    passes.push(msg);
  } else if (isWarn) {
    warnings.push(msg);
  } else {
    errors.push(msg);
  }
}

// 1. 必备规格与治理文件检查
const requiredDocs = ['SPEC.md', 'AGENTS.md', 'ACCEPTANCE.md', 'VERSIONS.md', '验收记录.md'];
for (const doc of requiredDocs) {
  check(fs.existsSync(path.join(ROOT, doc)), `必备文档存在：${doc}`);
}

// 2. 凭据、隐私与工作隔离硬扫描
const FORBIDDEN_PATTERNS = [
  { name: 'OpenAI/DeepSeek 明文密钥', re: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
  { name: 'AWS 密钥', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'GitHub Token', re: /\bghp_[A-Za-z0-9]{30,}\b/ },
  { name: '私钥块', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: '疑似明文密码赋值', re: /(?:password|passwd|pwd)\s*[:=]\s*["'][^"']{4,}["']/i },
  { name: '疑似外部手机号泄露', re: /(?:phone|mobile|账号|手机)\s*[:：=]\s*["']?1[3-9]\d{9}["']?/i },
  { name: '单位内部工作路径混入', re: /单位内部目录/ }
];

const IGNORE_DIRS = new Set(['node_modules', '.git', 'dist', '.vite']);
const SCAN_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.vue', '.html', '.css', '.json', '.md', '.txt', '.env']);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else {
      const ext = path.extname(entry.name).toLowerCase();
      if (SCAN_EXTS.has(ext) || entry.name.startsWith('.env')) {
        out.push(full);
      }
    }
  }
  return out;
}

const selfFile = path.resolve(ROOT, 'scripts', 'verify-project.mjs');
let leakCount = 0;
for (const file of walk(ROOT)) {
  if (path.resolve(file) === selfFile) continue;
  const content = fs.readFileSync(file, 'utf8');
  for (const p of FORBIDDEN_PATTERNS) {
    if (p.re.test(content)) {
      leakCount++;
      errors.push(`安全红灯：${path.relative(ROOT, file)} 命中「${p.name}」`);
    }
  }
}
check(leakCount === 0, '全仓安全与公私隔离扫描零命中');

// 3. 版本号一致性检查（package.json vs VERSIONS.md）
const pkgPath = path.join(ROOT, 'package.json');
const versionsPath = path.join(ROOT, 'VERSIONS.md');
if (fs.existsSync(pkgPath) && fs.existsSync(versionsPath)) {
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const verText = fs.readFileSync(versionsPath, 'utf8');
    const match = verText.match(/^##\s+v?(\d+\.\d+\.\d+)/m);
    const docVer = match ? match[1] : null;
    check(
      Boolean(pkg.version && docVer && pkg.version === docVer),
      `版本号一致：package.json (${pkg.version || '缺失'}) === VERSIONS.md (${docVer || '缺失'})`
    );
  } catch (e) {
    errors.push(`解析 package.json 失败：${e.message}`);
  }
} else {
  check(false, 'package.json 尚未由 Qoder 初始化（当前处于预注册规格阶段）', true);
}

// 4. 运行自动化单元测试（仅当 package.json 存在且配置了 test 时）
if (fs.existsSync(pkgPath)) {
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  if (pkg.scripts && pkg.scripts.test) {
    try {
      execSync('npm test', { cwd: ROOT, stdio: 'pipe' });
      passes.push('自动化单元测试 npm test 全部通过');
    } catch (e) {
      errors.push(`自动化单元测试 npm test 失败：\n${(e.stdout || '').toString().slice(-500)}\n${(e.stderr || '').toString().slice(-500)}`);
    }
  } else {
    warnings.push('package.json 尚未配置 npm test 脚本');
  }
}

// 5. dist/ 打包产物 Qoder Sites 避坑检查
const distDir = path.join(ROOT, 'dist');
const distIndex = path.join(distDir, 'index.html');
if (fs.existsSync(distIndex)) {
  const html = fs.readFileSync(distIndex, 'utf8');
  check(!/(?:src|href)="\/assets\//.test(html), 'dist/index.html 使用相对路径（无 /assets/ 白屏风险）');
  check(/name=["']viewport["']/.test(html), 'dist/index.html 包含移动端 viewport 声明');
  check(!/fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com/.test(html), 'dist/index.html 无外网字体/不可控 CDN 依赖', true);
} else {
  warnings.push('dist/index.html 尚未构建（构建后将自动检查相对路径与移动端声明）');
}

// 6. 过程证据盘点
const evidenceDir = path.join(ROOT, 'evidence');
if (fs.existsSync(evidenceDir)) {
  const files = fs.readdirSync(evidenceDir).filter((f) => f !== 'README.md');
  check(files.length > 0, `evidence/ 已留存过程证据文件 ${files.length} 个`, true);
} else {
  warnings.push('evidence/ 目录不存在');
}

// 输出报告
console.log('\n========== 羽球局主 · CourtFlow 体检报告 ==========');
for (const p of passes) console.log(`  [PASS] ${p}`);
for (const w of warnings) console.log(`  [WARN] ${w}`);
for (const e of errors) console.log(`  [FAIL] ${e}`);
console.log(`总结：通过 ${passes.length} ｜ 提醒 ${warnings.length} ｜ 红灯 ${errors.length}\n`);

process.exit(errors.length > 0 ? 1 : 0);
