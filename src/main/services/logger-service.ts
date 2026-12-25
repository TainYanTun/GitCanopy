import log from 'electron-log';
import * as path from 'path';

// Resolve the Electron app lazily so this module can be imported in plain Node/Bun
// (e.g. unit tests) without the Electron runtime.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const electron = (() => {
  try {
    return require('electron');
  } catch {
    return null;
  }
})();
const electronApp = electron && typeof electron === 'object' ? electron.app : null;

// Configure logging
log.transports.console.format = '{h}:{i}:{s} {text}';
if (electronApp && typeof electronApp.getPath === 'function') {
  log.transports.file.level = 'info';
  log.transports.file.resolvePathFn = () => path.join(electronApp.getPath('userData'), 'logs/main.log');
} else {
  // Outside Electron (tests/scripts) don't scatter log files around
  log.transports.file.level = false;
}

// Capture unhandled errors
try {
  log.errorHandler.startCatching();
} catch {
  // Not available outside Electron
}

export const logger = log;

export const logError = (context: string, error: unknown) => {
  const errorMessage = error instanceof Error ? error.message : String(error);
  const errorStack = error instanceof Error ? error.stack : '';
  logger.error(`[${context}] ${errorMessage}`, errorStack);
};

export const logInfo = (context: string, message: string) => {
  logger.info(`[${context}] ${message}`);
};

export const logWarn = (context: string, message: string) => {
  logger.warn(`[${context}] ${message}`);
};
