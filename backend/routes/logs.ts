import { join } from "path";
import { appendFile, mkdir, readFile } from "node:fs/promises";

export async function handleConsoleLogs(req: Request, _url: URL, ctx: { ROOT_DIR: string }) {
  const { ROOT_DIR } = ctx;
  const logsDir = join(ROOT_DIR, 'logs', 'browser');
  const logFile = join(logsDir, 'console.log');

  try {
    if (req.method === "POST") {
      const bodyRequest = req.clone();
      void persistConsoleLogs(bodyRequest, logsDir, logFile);
      return Response.json({ success: true, queued: true });
    }

    if (req.method === "GET") {
      const logs = await readFile(logFile, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return '';
        throw error;
      });
      return Response.json({ logs });
    }

    return Response.json({ error: "Method not allowed" }, { status: 405 });
  } catch (err: any) {
    console.error('[Console Logger] Error:', err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}

async function persistConsoleLogs(req: { json(): Promise<unknown> }, logsDir: string, logFile: string) {
  try {
    const body: any = await req.json();
    const logs = body.logs;

    if (Array.isArray(logs)) {
      await mkdir(logsDir, { recursive: true });

      const logLines = logs.map((log: any) => {
        const timestamp = new Date(log.timestamp).toISOString();
        const levelPadded = log.level.toUpperCase().padEnd(5);
        return `[${timestamp}] [${levelPadded}] [${log.session}] ${log.message}`;
      }).join('\n') + '\n';

      try {
        await appendFile(logFile, logLines, 'utf-8');
      } catch (writeErr) {
        console.error('[Console Logger] Failed to write logs:', writeErr);
      }
    }
  } catch (err: any) {
    console.error('[Console Logger] Error:', err);
  }
}
