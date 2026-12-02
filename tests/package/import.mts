import {
  createKernel,
  definePlugin,
  KernelInstance,
  KernelState,
  PluginError,
  type ErrorStrategy,
  type EventMap,
  type InstallableKernel,
  type Kernel,
  type MaybePromise,
  type Plugin,
  type PluginFactory,
  type Unsubscribe,
} from '@oxog/plugin';

interface Context {
  hits: number;
}
interface Events extends EventMap {
  hit: { by: number };
}

export const counter: PluginFactory<Context, { step: number }> = definePlugin<
  Context,
  { step: number }
>((options) => ({
  name: `counter-${options.step}`,
  version: '1.0.0',
  install(kernel: InstallableKernel<Context>) {
    kernel.on('hit', () => undefined);
  },
  onInit(context): MaybePromise<void> {
    context.hits += options.step;
  },
}));
export const plugin: Plugin<Context> = counter({ step: 1 });
export const kernel: KernelInstance<Context, Events> = createKernel<Context, Events>({
  context: { hits: 0 },
}).use(plugin);
export const asKernel: Kernel<Context> = kernel;
export const off: Unsubscribe = kernel.on('hit', (payload) => void payload.by);
export const strategy: ErrorStrategy = 'isolate';
export const ready: boolean = kernel.isInitialized();
export const state: KernelState = KernelState.Ready;
export const error: PluginError = new PluginError('boom', 'counter');
export const pluginName: string = error.pluginName;
