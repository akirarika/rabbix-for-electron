import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
const publishDir = process.cwd();
const testRoot = process.argv[2];
rmSync(testRoot, { recursive: true, force: true });
const dshHome = join(testRoot, 'dsh-home');
const workspace = join(testRoot, 'workspace');
const profileDir = join(dshHome, 'profiles', 'box');
mkdirSync(profileDir, { recursive: true });
mkdirSync(workspace, { recursive: true });
process.env.DSH_HOME = dshHome;
process.env.DSH_TELEMETRY_DISABLED = '1';
const appBoot = await import('@deepseek-ai/dsh-app-boot');
appBoot.initProfile(profileDir, ['@deepseek-ai/dsh-base']);
writeFileSync(join(profileDir, 'cordis.patch.yml'), '- id: hmr\n  disabled: true\n- id: plugin-manager\n  disabled: true\n- id: session-telemetry-otel\n  disabled: true\n');
const installAnchor = join(publishDir, 'package.json');
const profile = appBoot.loadProfileDirectory('box', profileDir, installAnchor);
const resolution = await appBoot.createRuntimeResolution({ installAnchor, profile });
const rootConfigPath = join(profileDir, 'cordis.yml');
writeFileSync(rootConfigPath, '[]\n');
const profileContext = { name: 'box', dir: profile.dir, patchPath: profile.patchPath, installAnchor, startedBundles: (profile.layers ?? []).map(l => l.packageName), cwd: publishDir, home: dshHome, overlayPaths: [], telemetryDisabledEnv: process.env.DSH_TELEMETRY_DISABLED };
const ctx = await appBoot.boot('box', rootConfigPath, appBoot.readProfilePatches('box', profileContext, profile), async (hostCtx) => {
  hostCtx.provide('profileContext', profileContext);
  await hostCtx.plugin(appBoot.PluginPackages, { resolution });
});
try {
  const { credentialRef } = await import('@deepseek-ai/dsh-credentials');
  const ref = credentialRef('BOX_TEST_KEY');
  console.log('credential before', JSON.stringify(await ctx.credentials.resolve(ref)));
  process.env.BOX_TEST_KEY = 'test-key-value';
  console.log('credential after', JSON.stringify(await ctx.credentials.resolve(ref)));
  const ops = [{ op: 'set', path: ['providers'], value: { testgw: { apiKeyEnv: 'BOX_TEST_KEY', displayName: 'Test Gateway', api: 'openai-completions', baseURL: 'https://example.com/v1', models: [{ id: 'm1', input: ['text'], contextWindow: 1000000, maxTokens: 128000 }] } } }];
  await ctx.settings.mutate('llm-pi-ai', ops);
  console.log('providers after mutate', JSON.stringify(ctx.llm.listProviders().map(p => p.id).filter(id => id.includes('test') || id === 'box-role')));
  const info = await ctx.llm.resolveModelInfo('testgw', 'm1');
  console.log('resolved model', JSON.stringify({ provider: info.provider, id: info.id, name: info.name, context: info.context, defaultMaxTokens: info.defaultMaxTokens, input: info.inputModalities }));
  await ctx.settings.mutate('llm-pi-ai', [{ op: 'set', path: ['providers'], value: {} }]);
  console.log('providers after clear', JSON.stringify(ctx.llm.listProviders().map(p => p.id).filter(id => id.includes('test'))));
  console.log('patch file after', JSON.stringify((await import('node:fs')).readFileSync(join(profileDir, 'cordis.patch.yml'), 'utf8').slice(0, 500)));
} finally {
  await ctx.fiber.dispose();
}
