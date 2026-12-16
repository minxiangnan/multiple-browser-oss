export interface UpdateStatus {
  current: string;
  phase: 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'installing' | 'error';
  version?: string;
  percent?: number;
  message?: string;
  rollback?: boolean;
}
