import type { MultiBrowserApi, StartupLockApi } from '../preload';

declare global {
  interface Window {
    multiBrowser: MultiBrowserApi;
    startupLock?: StartupLockApi;
  }
}

export {};
