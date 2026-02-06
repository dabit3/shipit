import { execSync } from 'child_process';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const testDir = join(__dirname, 'fixtures');
const cliPath = join(__dirname, '..', 'src', 'cli.js');

function setup() {
  if (existsSync(testDir)) {
    rmSync(testDir, { recursive: true });
  }
  mkdirSync(testDir, { recursive: true });
}

function cleanup() {
  if (existsSync(testDir)) {
    rmSync(testDir, { recursive: true });
  }
}

function run(dir) {
  try {
    const output = execSync(`node ${cliPath} ${dir}`, { 
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe']
    });
    return { code: 0, output };
  } catch (e) {
    return { code: e.status, output: e.stdout || e.stderr };
  }
}

let passed = 0;
let failed = 0;

function test(name, fn) {
  setup();
  try {
    fn();
    console.log(`\x1b[32m✓\x1b[0m ${name}`);
    passed++;
  } catch (e) {
    console.log(`\x1b[31m✗\x1b[0m ${name}`);
    console.log(`  ${e.message}`);
    failed++;
  }
  cleanup();
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

// Tests

test('detects hardcoded localhost URLs', () => {
  writeFileSync(join(testDir, 'app.js'), `
    const API = "http://localhost:3000/api";
  `);
  const result = run(testDir);
  assert(result.code === 1, 'Should exit with code 1');
  assert(result.output.includes('localhost'), 'Should mention localhost');
});

test('detects exposed API keys', () => {
  writeFileSync(join(testDir, 'config.js'), `
    const key = "sk-1234567890abcdefghijklmnop";
  `);
  const result = run(testDir);
  assert(result.code === 1, 'Should exit with code 1');
  assert(result.output.includes('OpenAI API key'), 'Should detect OpenAI key');
});

test('warns on console.log statements', () => {
  writeFileSync(join(testDir, 'debug.js'), `
    console.log("debug info");
  `);
  const result = run(testDir);
  assert(result.output.includes('console.log'), 'Should detect console.log');
});

test('detects FIXME as error', () => {
  writeFileSync(join(testDir, 'todo.js'), `
    // FIXME: this is broken
  `);
  const result = run(testDir);
  assert(result.code === 1, 'Should exit with code 1 for FIXME');
});

test('passes clean project', () => {
  writeFileSync(join(testDir, 'clean.js'), `
    export function hello() {
      return "world";
    }
  `);
  writeFileSync(join(testDir, 'package.json'), JSON.stringify({
    name: "test",
    engines: { node: ">=18" }
  }));
  writeFileSync(join(testDir, '.gitignore'), '.env\nnode_modules');
  
  const result = run(testDir);
  assert(result.code === 0, 'Should exit with code 0');
  assert(result.output.includes('READY TO SHIP'), 'Should be ready to ship');
});

// Summary
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
