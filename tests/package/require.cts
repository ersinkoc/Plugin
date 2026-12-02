import plugin = require('@oxog/plugin');

const kernel: plugin.KernelInstance<{ ok: boolean }, plugin.EventMap> = plugin.createKernel({
  context: { ok: true },
});
const counter: plugin.Plugin<{ ok: boolean }> = plugin.definePlugin<{ ok: boolean }, void>(() => ({
  name: 'c',
  version: '1.0.0',
  install() {},
}))();
kernel.use(counter);
const error: plugin.PluginError = new plugin.PluginError('boom', 'c');
const name: string = error.pluginName;
void name;
