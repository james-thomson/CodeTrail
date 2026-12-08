/**
 * Integration tests in a real VS Code with the Red Hat Java extension.
 *
 * Phase 1 checks that definition / reference / implementation / symbol lookups work for Java and
 * TypeScript (build step 1), then follows call chains, branches, takes notes and goes back.
 * Phase 2 launches VS Code again on the same profile and workspace (a real close and reopen) and
 * checks the trails and notes are still there, and that spots are found again after edits.
 *
 *   npm run test:integration
 *
 * Needs network access to download VS Code and the Java extension on the first run.
 */
import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath, runTests } from '@vscode/test-electron';

async function main() {
  const root = path.resolve(__dirname, '../../..');
  const work = path.join(root, '.vscode-test');
  const ws = path.join(work, 'ws');
  const userData = path.join(work, 'trail-user-data');
  const extensions = path.join(work, 'trail-extensions');

  fs.rmSync(ws, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
  fs.cpSync(path.join(root, 'test-fixtures', 'workspace'), ws, { recursive: true });
  fs.mkdirSync(path.join(ws, '.vscode'), { recursive: true });
  fs.writeFileSync(path.join(ws, '.vscode', 'settings.json'), JSON.stringify({
    'java.server.launchMode': 'Standard',
    'java.project.sourcePaths': ['java-app/src/main/java'],
    'java.configuration.checkProjectSettingsExclusions': false,
    'codeTrail.symbolTimeoutMs': 60000,
    'codeTrail.previewPicks': false,
  }, null, 2));

  const vscodeExecutablePath = await downloadAndUnzipVSCode(process.env.VSCODE_VERSION ?? 'stable');
  const [cli, ...cliArgs] = resolveCliArgsFromVSCodeExecutablePath(vscodeExecutablePath);
  const dirs = [`--extensions-dir=${extensions}`, `--user-data-dir=${userData}`];
  const baseArgs = cliArgs.filter((a) => !a.startsWith('--extensions-dir') && !a.startsWith('--user-data-dir'));
  const install = cp.spawnSync(cli, [...baseArgs, ...dirs, '--install-extension', 'redhat.java'], {
    encoding: 'utf8', stdio: 'inherit', shell: process.platform === 'win32',
  });
  if (install.status !== 0) throw new Error('Could not install redhat.java');

  for (const phase of ['1', '2']) {
    console.log(`\n=== Code Trail integration, phase ${phase} ===`);
    await runTests({
      vscodeExecutablePath,
      extensionDevelopmentPath: root,
      extensionTestsPath: path.join(__dirname, 'suite', 'index'),
      launchArgs: [ws, ...dirs, '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes'],
      extensionTestsEnv: { CODE_TRAIL_PHASE: phase },
    });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
