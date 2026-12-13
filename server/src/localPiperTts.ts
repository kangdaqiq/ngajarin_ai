import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

const DEFAULT_MODEL_PATH = path.resolve(
  process.cwd(),
  'models',
  'piper',
  'id_ID-news_tts-medium.onnx'
);
const WORKER_SCRIPT_PATH = path.resolve(process.cwd(), 'scripts', 'piper_worker.py');

interface PendingRequest {
  resolve: (wavBase64: string) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

class LocalPiperWorker {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private readyPromise: Promise<void> | null = null;
  private pending = new Map<string, PendingRequest>();
  private reqCounter = 0;

  public isModelInstalled(): boolean {
    const modelPath = process.env.PIPER_MODEL_PATH?.trim() || DEFAULT_MODEL_PATH;
    return fs.existsSync(modelPath) && fs.existsSync(WORKER_SCRIPT_PATH);
  }

  private ensureStarted(): Promise<void> {
    if (this.proc && this.readyPromise) {
      return this.readyPromise;
    }

    const modelPath = process.env.PIPER_MODEL_PATH?.trim() || DEFAULT_MODEL_PATH;
    if (!fs.existsSync(modelPath)) {
      return Promise.reject(
        new Error(`Model Piper lokal tidak ditemukan di ${modelPath}.`)
      );
    }

    const pythonBin = process.env.PYTHON_BIN?.trim() || 'python';

    this.readyPromise = new Promise<void>((resolve, reject) => {
      const child = spawn(pythonBin, [WORKER_SCRIPT_PATH, modelPath], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });

      this.proc = child;
      let isReady = false;

      const startupTimer = setTimeout(() => {
        if (!isReady) {
          this.teardown(new Error('Piper local worker startup timeout.'));
          reject(new Error('Piper local worker startup timeout.'));
        }
      }, 20000);

      const rl = readline.createInterface({ input: child.stdout });
      rl.on('line', (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        try {
          const msg = JSON.parse(trimmed) as {
            ready?: boolean;
            id?: string;
            wavBase64?: string;
            error?: string;
          };

          if (msg.ready && !isReady) {
            isReady = true;
            clearTimeout(startupTimer);
            console.log('[PiperLocal] Warm Indonesian ONNX worker ready');
            resolve();
            return;
          }

          if (msg.id) {
            const entry = this.pending.get(msg.id);
            if (!entry) return;
            clearTimeout(entry.timer);
            this.pending.delete(msg.id);
            if (msg.wavBase64) {
              entry.resolve(msg.wavBase64);
            } else {
              entry.reject(new Error(msg.error || 'Piper local synthesis error'));
            }
          }
        } catch {
          // Ignore non-JSON stdout noise
        }
      });

      child.stderr.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8').trim();
        if (text && !text.includes('DeprecationWarning')) {
          console.warn('[PiperLocal]', text.slice(0, 180));
        }
      });

      child.on('error', (err) => {
        clearTimeout(startupTimer);
        this.teardown(err);
        if (!isReady) reject(err);
      });

      child.on('exit', (code) => {
        clearTimeout(startupTimer);
        const exitErr = new Error(`Piper local worker exited with code ${code ?? 'unknown'}`);
        this.teardown(exitErr);
        if (!isReady) reject(exitErr);
      });
    });

    return this.readyPromise;
  }

  private teardown(reason: Error): void {
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {
        // Ignore kill error
      }
      this.proc = null;
    }
    this.readyPromise = null;
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(reason);
      this.pending.delete(id);
    }
  }

  public async synthesizeWavBase64(text: string): Promise<string> {
    await this.ensureStarted();
    const proc = this.proc;
    if (!proc || !proc.stdin.writable) {
      throw new Error('Piper local worker stdin tidak tersedia.');
    }

    const id = `p-${++this.reqCounter}`;
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Piper local synthesis timeout (15s).'));
      }, 15000);

      this.pending.set(id, { resolve, reject, timer });
      proc.stdin.write(JSON.stringify({ id, text }) + '\n');
    });
  }

  public dispose(): void {
    this.teardown(new Error('Server shutting down'));
  }
}

export const localPiperWorker = new LocalPiperWorker();

process.on('exit', () => {
  localPiperWorker.dispose();
});
