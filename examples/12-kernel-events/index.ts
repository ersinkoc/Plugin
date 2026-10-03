/**
 * Example 12: Kernel Events
 *
 * This example demonstrates built-in kernel lifecycle events.
 */

import { createKernel } from '@oxog/plugin';
import type { EventMap } from '@oxog/types';
import type { Plugin } from '@oxog/plugin';

interface AppEvents extends EventMap {
  'app:ready': { at: number };
}

const kernel = createKernel<unknown, AppEvents>();

// Subscribe to kernel events. These event names are provided by the kernel
// itself and are always typed - no cast and no re-declaration needed.
kernel.on('kernel:init', (payload) => {
  console.log(`[KERNEL] Initializing at ${payload.timestamp}`);
});

kernel.on('kernel:ready', (payload) => {
  console.log(`[KERNEL] Ready! Plugins: ${payload.plugins.join(', ')}`);
});

kernel.on('kernel:destroy', (payload) => {
  console.log(`[KERNEL] Destroying at ${payload.timestamp}`);
});

kernel.on('kernel:destroyed', (payload) => {
  console.log(`[KERNEL] Destroyed at ${payload.timestamp}`);
});

kernel.on('plugin:install', (payload) => {
  console.log(`[PLUGIN] ${payload.name}@${payload.version} installed`);
});

// Create a plugin that emits custom events
const eventPlugin: Plugin = {
  name: 'event-emitter',
  version: '1.0.0',
  install() {},
  async onInit() {
    console.log('[PLUGIN] event-emitter initialized');
  },
  async onDestroy() {
    console.log('[PLUGIN] event-emitter destroyed');
  }
};

async function run() {
  console.log('=== Kernel Event Flow ===\n');

  console.log('Registering plugin...');
  kernel.use(eventPlugin);

  console.log('\nInitializing...');
  await kernel.init();

  console.log('\nDestroying...');
  await kernel.destroy();
}

run().catch(console.error);

// Expected output:
// === Kernel Event Flow ===
//
// Registering plugin...
// [PLUGIN] event-emitter@1.0.0 installed
//
// Initializing...
// [KERNEL] Initializing at 1234567890
// [PLUGIN] event-emitter initialized
// [KERNEL] Ready! Plugins: event-emitter
//
// Destroying...
// [KERNEL] Destroying at 1234567891
// [PLUGIN] event-emitter destroyed
// [KERNEL] Destroyed at 1234567891
