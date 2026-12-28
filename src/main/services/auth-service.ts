import * as net from 'net';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import { BrowserWindow } from 'electron';
import { logError } from './logger-service';

export class AuthService {
  private server: net.Server | null = null;
  private socketPath: string = '';
  private runtimeDir: string | null = null;
  private activeSocket: net.Socket | null = null;
  private mainWindow: BrowserWindow | null = null;

  constructor() {
    this.socketPath = this.getSocketPath();
  }

  public setMainWindow(window: BrowserWindow) {
    this.mainWindow = window;
  }

  public getSocketPath(): string {
    if (process.platform === 'win32') {
      return path.join('\\\\.\\pipe', `gitcanopy-auth-${process.pid}`);
    }
    if (!this.socketPath) {
      // Create a private (0700) directory with an unpredictable name instead of
      // exposing a predictable socket directly in the shared temp directory.
      const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gitcanopy-auth-'));
      try {
        fs.chmodSync(runtimeDir, 0o700);
      } catch (e) {
        logError('AuthService', `Failed to secure auth runtime directory: ${e}`);
      }
      this.runtimeDir = runtimeDir;
      this.socketPath = path.join(runtimeDir, 's');
    }
    return this.socketPath;
  }

  public async start(): Promise<string> {
    if (this.server) return this.socketPath;

    // Ensure path is initialized even if start() is called directly.
    const socketPath = this.getSocketPath();

    // Clean up a stale socket inside our own private directory if needed
    if (process.platform !== 'win32' && fs.existsSync(socketPath)) {
      try {
        fs.unlinkSync(socketPath);
      } catch (_e) { /* ignore */ }
    }

    return new Promise((resolve, reject) => {
      this.server = net.createServer((socket) => {
        this.activeSocket = socket;

        socket.on('data', (data) => {
          if (this.activeSocket !== socket) return;
          const prompt = data.toString();
          this.handleAuthRequest(prompt);
        });

        socket.on('error', (err) => {
          logError('AuthService', `Socket error: ${err}`);
          socket.destroy();
        });

        socket.on('close', () => {
          // Ignore late close events from a socket that has already been replaced.
          if (this.activeSocket === socket) {
            this.cleanupActiveRequest();
          }
        });
      });

      this.server.listen(socketPath, () => {
        // Secure the socket file permissions on Unix systems
        if (process.platform !== 'win32') {
          try {
            fs.chmodSync(socketPath, 0o600);
          } catch (e) {
            logError('AuthService', `Failed to set socket permissions: ${e}`);
          }
        }
        // console.log('[AuthService] Listening on', this.socketPath);
        resolve(socketPath);
      });

      this.server.on('error', (err) => {
        reject(err);
      });
    });
  }

  public stop() {
    if (this.server) {
      this.server.close();
      this.server = null;
    }
    if (this.activeSocket && !this.activeSocket.destroyed) {
      this.activeSocket.destroy();
    }
    this.cleanupActiveRequest();

    if (process.platform !== 'win32') {
      try {
        if (this.socketPath && fs.existsSync(this.socketPath)) {
          fs.unlinkSync(this.socketPath);
        }
      } catch (_e) { /* ignore */ }
      try {
        if (this.runtimeDir) {
          fs.rmdirSync(this.runtimeDir);
        }
      } catch (_e) { /* ignore */ }
      this.runtimeDir = null;
      this.socketPath = '';
    }
  }

  private handleAuthRequest(prompt: string) {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        // Parse prompt to give context
        // E.g. "Password for 'https://user@github.com':"
        // E.g. "Username for 'https://github.com':"
        this.mainWindow.webContents.send('auth-request', { prompt });
    } else {
        // No window, cancel immediately
        this.cancelAuth();
    }
  }

  public submitCredentials(answer: string) {
    if (this.activeSocket && !this.activeSocket.destroyed) {
      this.activeSocket.write(answer);
      this.activeSocket.end();
    }
    this.cleanupActiveRequest();
  }

  public cancelAuth() {
    if (this.activeSocket && !this.activeSocket.destroyed) {
      this.activeSocket.destroy();
    }
    this.cleanupActiveRequest();
  }

  private cleanupActiveRequest() {
    this.activeSocket = null;
  }
}
