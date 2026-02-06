#!/usr/bin/env node

import { readFileSync, existsSync, readdirSync, statSync } from 'fs';
import { join, extname, relative } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ANSI colors
const colors = {
  reset: '\x1b[0m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
  dim: '\x1b[2m',
  bold: '\x1b[1m'
};

const c = {
  error: (s) => `${colors.red}${s}${colors.reset}`,
  warn: (s) => `${colors.yellow}${s}${colors.reset}`,
  success: (s) => `${colors.green}${s}${colors.reset}`,
  info: (s) => `${colors.blue}${s}${colors.reset}`,
  dim: (s) => `${colors.dim}${s}${colors.reset}`,
  bold: (s) => `${colors.bold}${s}${colors.reset}`,
  cyan: (s) => `${colors.cyan}${s}${colors.reset}`
};

// File patterns to scan
const CODE_EXTENSIONS = ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.vue', '.svelte'];
const CONFIG_FILES = ['package.json', 'next.config.js', 'next.config.mjs', 'vite.config.js', 'vite.config.ts', 'webpack.config.js', '.env', '.env.local', '.env.production'];

// Directories to skip
const SKIP_DIRS = ['node_modules', '.git', 'dist', 'build', '.next', 'coverage', '.cache', 'vendor'];

class ShipIt {
  constructor(targetDir, options = {}) {
    this.targetDir = targetDir;
    this.options = options;
    this.issues = [];
    this.warnings = [];
    this.passed = [];
  }

  log(message) {
    if (!this.options.quiet) {
      console.log(message);
    }
  }

  addIssue(category, message, file = null, line = null, severity = 'error') {
    const issue = { category, message, file, line, severity };
    if (severity === 'error') {
      this.issues.push(issue);
    } else {
      this.warnings.push(issue);
    }
  }

  addPass(category, message) {
    this.passed.push({ category, message });
  }

  getFiles(dir, extensions = CODE_EXTENSIONS) {
    const files = [];
    
    const walk = (currentDir) => {
      if (!existsSync(currentDir)) return;
      
      const entries = readdirSync(currentDir);
      for (const entry of entries) {
        const fullPath = join(currentDir, entry);
        
        if (SKIP_DIRS.includes(entry)) continue;
        
        try {
          const stat = statSync(fullPath);
          if (stat.isDirectory()) {
            walk(fullPath);
          } else if (stat.isFile()) {
            const ext = extname(entry);
            if (extensions.includes(ext) || extensions.includes(entry)) {
              files.push(fullPath);
            }
          }
        } catch (e) {
          // Skip inaccessible files
        }
      }
    };
    
    walk(dir);
    return files;
  }

  readFile(filePath) {
    try {
      return readFileSync(filePath, 'utf8');
    } catch (e) {
      return null;
    }
  }

  // Check for debug mode indicators
  checkDebugMode() {
    const patterns = [
      { regex: /console\.(log|debug|trace)\s*\(/g, msg: 'console.log/debug statement found' },
      { regex: /debugger\s*;/g, msg: 'debugger statement found' },
      { regex: /DEBUG\s*[:=]\s*true/gi, msg: 'DEBUG flag set to true' },
      { regex: /DEVELOPMENT\s*[:=]\s*true/gi, msg: 'DEVELOPMENT flag set to true' }
    ];

    const files = this.getFiles(this.targetDir);
    let foundIssues = false;

    for (const file of files) {
      const content = this.readFile(file);
      if (!content) continue;

      const lines = content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        for (const pattern of patterns) {
          if (pattern.regex.test(line)) {
            // Reset regex lastIndex
            pattern.regex.lastIndex = 0;
            this.addIssue('debug', pattern.msg, relative(this.targetDir, file), i + 1, 'warn');
            foundIssues = true;
          }
        }
      }
    }

    if (!foundIssues) {
      this.addPass('debug', 'No debug statements found');
    }
  }

  // Check for hardcoded dev URLs
  checkDevUrls() {
    const patterns = [
      { regex: /https?:\/\/localhost[:\d]*/g, msg: 'Hardcoded localhost URL' },
      { regex: /https?:\/\/127\.0\.0\.1[:\d]*/g, msg: 'Hardcoded 127.0.0.1 URL' },
      { regex: /https?:\/\/0\.0\.0\.0[:\d]*/g, msg: 'Hardcoded 0.0.0.0 URL' },
      { regex: /['"]http:\/\/[^'"]+['"]/g, msg: 'Non-HTTPS URL (consider HTTPS for production)' }
    ];

    const files = this.getFiles(this.targetDir);
    let foundIssues = false;

    for (const file of files) {
      // Skip config files that legitimately reference localhost
      if (file.includes('.config.') || file.includes('vite.config') || file.includes('webpack.config')) {
        continue;
      }

      const content = this.readFile(file);
      if (!content) continue;

      const lines = content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        
        // Skip comments
        if (line.trim().startsWith('//') || line.trim().startsWith('*')) continue;
        
        for (const pattern of patterns) {
          if (pattern.regex.test(line)) {
            pattern.regex.lastIndex = 0;
            this.addIssue('urls', pattern.msg, relative(this.targetDir, file), i + 1, 'error');
            foundIssues = true;
          }
        }
      }
    }

    if (!foundIssues) {
      this.addPass('urls', 'No hardcoded dev URLs found');
    }
  }

  // Check for exposed secrets/API keys
  checkSecrets() {
    const patterns = [
      { regex: /['"]sk-[a-zA-Z0-9]{20,}['"]/g, msg: 'Possible OpenAI API key exposed' },
      { regex: /['"]ghp_[a-zA-Z0-9]{36}['"]/g, msg: 'Possible GitHub token exposed' },
      { regex: /['"]xoxb-[a-zA-Z0-9-]+['"]/g, msg: 'Possible Slack token exposed' },
      { regex: /['"]AKIA[A-Z0-9]{16}['"]/g, msg: 'Possible AWS access key exposed' },
      { regex: /API_KEY\s*[:=]\s*['"][^'"]{10,}['"]/gi, msg: 'Hardcoded API key' },
      { regex: /SECRET\s*[:=]\s*['"][^'"]{10,}['"]/gi, msg: 'Hardcoded secret' },
      { regex: /PASSWORD\s*[:=]\s*['"][^'"]+['"]/gi, msg: 'Hardcoded password' },
      { regex: /PRIVATE_KEY\s*[:=]\s*['"][^'"]+['"]/gi, msg: 'Hardcoded private key' }
    ];

    const files = this.getFiles(this.targetDir);
    let foundIssues = false;

    for (const file of files) {
      // Skip .env files - those are expected to have secrets
      if (file.includes('.env')) continue;

      const content = this.readFile(file);
      if (!content) continue;

      const lines = content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        
        // Skip if accessing from process.env
        if (line.includes('process.env')) continue;
        
        for (const pattern of patterns) {
          if (pattern.regex.test(line)) {
            pattern.regex.lastIndex = 0;
            this.addIssue('secrets', pattern.msg, relative(this.targetDir, file), i + 1, 'error');
            foundIssues = true;
          }
        }
      }
    }

    if (!foundIssues) {
      this.addPass('secrets', 'No exposed secrets detected');
    }
  }

  // Check for source maps in production
  checkSourceMaps() {
    const buildDirs = ['dist', 'build', '.next', 'out'];
    let foundMaps = false;

    for (const buildDir of buildDirs) {
      const fullPath = join(this.targetDir, buildDir);
      if (!existsSync(fullPath)) continue;

      const mapFiles = this.getFiles(fullPath, ['.map']);
      if (mapFiles.length > 0) {
        this.addIssue('sourcemaps', `${mapFiles.length} source map file(s) found in ${buildDir}/`, buildDir, null, 'warn');
        foundMaps = true;
      }
    }

    if (!foundMaps) {
      this.addPass('sourcemaps', 'No source maps in build directories');
    }
  }

  // Check package.json for dev dependencies issues
  checkDependencies() {
    const pkgPath = join(this.targetDir, 'package.json');
    if (!existsSync(pkgPath)) {
      this.addPass('dependencies', 'No package.json found (not a Node.js project)');
      return;
    }

    try {
      const pkg = JSON.parse(this.readFile(pkgPath));
      
      // Check if dev dependencies are accidentally in dependencies
      const devPatterns = ['eslint', 'prettier', 'jest', 'mocha', 'chai', '@types/', 'typescript', 'webpack', 'vite', 'rollup', 'nodemon', 'ts-node'];
      const deps = pkg.dependencies || {};
      
      let foundDevInProd = false;
      for (const dep of Object.keys(deps)) {
        if (devPatterns.some(p => dep.includes(p))) {
          this.addIssue('dependencies', `Dev dependency "${dep}" in production dependencies`, 'package.json', null, 'warn');
          foundDevInProd = true;
        }
      }

      if (!foundDevInProd) {
        this.addPass('dependencies', 'No dev dependencies in production');
      }

      // Check for missing engines field
      if (!pkg.engines) {
        this.addIssue('dependencies', 'Missing "engines" field - specify Node.js version', 'package.json', null, 'warn');
      } else {
        this.addPass('dependencies', 'Node.js version specified in engines');
      }

    } catch (e) {
      this.addIssue('dependencies', 'Failed to parse package.json', 'package.json', null, 'error');
    }
  }

  // Check for environment variable usage
  checkEnvVars() {
    const files = this.getFiles(this.targetDir);
    const envVars = new Set();
    const envExamplePath = join(this.targetDir, '.env.example');
    const envPath = join(this.targetDir, '.env');

    // Collect all process.env usages
    for (const file of files) {
      const content = this.readFile(file);
      if (!content) continue;

      const matches = content.matchAll(/process\.env\.([A-Z_][A-Z0-9_]*)/g);
      for (const match of matches) {
        envVars.add(match[1]);
      }
    }

    if (envVars.size === 0) {
      this.addPass('env', 'No environment variables used');
      return;
    }

    // Check for .env.example
    if (!existsSync(envExamplePath)) {
      this.addIssue('env', `Using ${envVars.size} env vars but no .env.example file`, null, null, 'warn');
    } else {
      this.addPass('env', '.env.example file exists');
    }

    // Check if .env is gitignored
    const gitignorePath = join(this.targetDir, '.gitignore');
    if (existsSync(gitignorePath)) {
      const gitignore = this.readFile(gitignorePath);
      if (!gitignore.includes('.env')) {
        this.addIssue('env', '.env not in .gitignore - secrets may be committed', '.gitignore', null, 'error');
      } else {
        this.addPass('env', '.env is gitignored');
      }
    }
  }

  // Check for common security headers (Next.js, etc.)
  checkSecurityHeaders() {
    const nextConfigPaths = ['next.config.js', 'next.config.mjs', 'next.config.ts'];
    
    for (const configFile of nextConfigPaths) {
      const configPath = join(this.targetDir, configFile);
      if (!existsSync(configPath)) continue;

      const content = this.readFile(configPath);
      if (!content) continue;

      // Check for security headers
      if (!content.includes('headers') || !content.includes('X-Frame-Options')) {
        this.addIssue('headers', 'Consider adding security headers (X-Frame-Options, CSP, etc.)', configFile, null, 'warn');
      } else {
        this.addPass('headers', 'Security headers configured');
      }
      return;
    }

    // Check for helmet in Express apps
    const pkgPath = join(this.targetDir, 'package.json');
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(this.readFile(pkgPath) || '{}');
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      
      if (deps.express && !deps.helmet) {
        this.addIssue('headers', 'Express app without helmet - consider adding for security headers', 'package.json', null, 'warn');
      }
    }
  }

  // Check for TODO/FIXME comments
  checkTodos() {
    const files = this.getFiles(this.targetDir);
    let todoCount = 0;
    let fixmeCount = 0;

    for (const file of files) {
      const content = this.readFile(file);
      if (!content) continue;

      const lines = content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/\bTODO\b/i.test(line)) {
          todoCount++;
          if (todoCount <= 5) {
            this.addIssue('todos', 'TODO comment found', relative(this.targetDir, file), i + 1, 'warn');
          }
        }
        if (/\bFIXME\b/i.test(line)) {
          fixmeCount++;
          this.addIssue('todos', 'FIXME comment found - fix before shipping!', relative(this.targetDir, file), i + 1, 'error');
        }
      }
    }

    if (todoCount > 5) {
      this.addIssue('todos', `... and ${todoCount - 5} more TODO comments`, null, null, 'warn');
    }

    if (todoCount === 0 && fixmeCount === 0) {
      this.addPass('todos', 'No TODO/FIXME comments');
    }
  }

  async run() {
    console.log(`\n${c.cyan('shipit')} ${c.dim('v1.0.0')} - Production Readiness Check\n`);
    console.log(`${c.dim('Scanning:')} ${this.targetDir}\n`);
    console.log(c.dim('─'.repeat(60)) + '\n');

    // Run all checks
    this.checkDebugMode();
    this.checkDevUrls();
    this.checkSecrets();
    this.checkSourceMaps();
    this.checkDependencies();
    this.checkEnvVars();
    this.checkSecurityHeaders();
    this.checkTodos();

    // Print results
    if (this.passed.length > 0) {
      console.log(c.success(c.bold('PASSED')) + '\n');
      for (const pass of this.passed) {
        console.log(`  ${c.success('✓')} ${c.dim(`[${pass.category}]`)} ${pass.message}`);
      }
      console.log('');
    }

    if (this.warnings.length > 0) {
      console.log(c.warn(c.bold('WARNINGS')) + '\n');
      for (const warn of this.warnings) {
        const location = warn.file ? `${warn.file}${warn.line ? `:${warn.line}` : ''}` : '';
        console.log(`  ${c.warn('!')} ${c.dim(`[${warn.category}]`)} ${warn.message}`);
        if (location) console.log(`    ${c.dim(location)}`);
      }
      console.log('');
    }

    if (this.issues.length > 0) {
      console.log(c.error(c.bold('ERRORS')) + '\n');
      for (const issue of this.issues) {
        const location = issue.file ? `${issue.file}${issue.line ? `:${issue.line}` : ''}` : '';
        console.log(`  ${c.error('✗')} ${c.dim(`[${issue.category}]`)} ${issue.message}`);
        if (location) console.log(`    ${c.dim(location)}`);
      }
      console.log('');
    }

    // Summary
    console.log(c.dim('─'.repeat(60)) + '\n');
    
    const total = this.passed.length + this.warnings.length + this.issues.length;
    console.log(`${c.bold('Summary:')} ${c.success(`${this.passed.length} passed`)} | ${c.warn(`${this.warnings.length} warnings`)} | ${c.error(`${this.issues.length} errors`)}\n`);

    if (this.issues.length > 0) {
      console.log(c.error('✗ NOT READY TO SHIP') + '\n');
      console.log(c.dim('Fix the errors above before deploying to production.\n'));
      return 1;
    } else if (this.warnings.length > 0) {
      console.log(c.warn('! SHIP WITH CAUTION') + '\n');
      console.log(c.dim('Review the warnings above before deploying.\n'));
      return 0;
    } else {
      console.log(c.success('✓ READY TO SHIP!') + '\n');
      return 0;
    }
  }
}

// CLI
const args = process.argv.slice(2);
const targetDir = args[0] || process.cwd();
const options = {
  quiet: args.includes('--quiet') || args.includes('-q')
};

if (args.includes('--help') || args.includes('-h')) {
  console.log(`
${c.cyan('shipit')} - Production Readiness Validator

${c.bold('Usage:')}
  shipit [directory] [options]

${c.bold('Options:')}
  -h, --help     Show this help message
  -q, --quiet    Suppress non-essential output

${c.bold('Checks:')}
  - Debug statements (console.log, debugger)
  - Hardcoded dev URLs (localhost, 127.0.0.1)
  - Exposed secrets and API keys
  - Source maps in build directories
  - Dev dependencies in production
  - Environment variable documentation
  - Security headers configuration
  - TODO/FIXME comments

${c.bold('Examples:')}
  shipit                    Check current directory
  shipit ./my-app           Check specific directory
  shipit ./my-app --quiet   Quiet mode

${c.dim('Inspired by tirith - pre-execution security for your deployments.')}
`);
  process.exit(0);
}

const shipit = new ShipIt(targetDir, options);
shipit.run().then(code => process.exit(code));
