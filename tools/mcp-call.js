// 通过 cloudbase-mcp 调用工具（stdio JSON-RPC）
const { spawn } = require('child_process');
const path = require('path');

const CLI = 'C:\\Users\\Admin\\AppData\\Roaming\\npm\\node_modules\\@cloudbase\\cli\\bin\\cloudbase-mcp';
const child = spawn(process.execPath, [CLI], {
  stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, NODE_PATH: 'C:\\Users\\Admin\\AppData\\Local\\Temp\\opencode\\sdk\\node_modules' }
});
let buf = '';
const pending = new Map();
let nextId = 1;

child.stderr.on('data', d => process.stderr.write('[mcp-err] ' + d.toString()));
child.stdout.on('data', d => {
  buf += d.toString();
  const lines = buf.split('\n');
  buf = lines.pop();
  for (const line of lines) {
    if (!line.trim()) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  }
});

function call(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, resolve);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('timeout ' + method)); } }, 60000);
  });
}

async function main() {
  await call('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'oc-cli', version: '1.0' }
  });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');

  const tool = process.argv[2] || 'auth';
  const args = process.argv[3] ? JSON.parse(process.argv[3]) : {};
  const r = await call('tools/call', { name: tool, arguments: args });
  console.log(JSON.stringify(r, null, 2));
  child.kill();
}

main().catch(e => { console.error('ERR', e.message); child.kill(); process.exit(1); });
