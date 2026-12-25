import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { ChatHistoryService } from "./chat-history-service";
import { ChatMessage } from "../../shared/types";

const tempDirs: string[] = [];

function createService(maxMessagesPerRepo?: number): { service: ChatHistoryService; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "gitcanopy-chat-"));
  tempDirs.push(dir);
  const filePath = join(dir, "chat-history.json");
  return {
    service: new ChatHistoryService(filePath, maxMessagesPerRepo),
    dir,
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("ChatHistoryService", () => {
  test("persists history per repository independently", async () => {
    const { service } = createService();
    const repoA: ChatMessage[] = [
      { role: "user", content: "list MRs", timestamp: 1 },
      {
        role: "agent",
        content: "Here are the MRs",
        timestamp: 2,
        steps: [{ step: 1, tool: "list_merge_requests", status: "ok", durationMs: 12 }],
      },
    ];
    const repoB: ChatMessage[] = [{ role: "user", content: "pipelines", timestamp: 3 }];

    await service.saveHistory("/repo/a", repoA);
    await service.saveHistory("/repo/b", repoB);

    expect(await service.getHistory("/repo/a")).toEqual(repoA);
    expect(await service.getHistory("/repo/b")).toEqual(repoB);
    expect(await service.getHistory("/repo/unknown")).toEqual([]);
  });

  test("clears history for one repository without touching others", async () => {
    const { service } = createService();
    await service.saveHistory("/repo/a", [{ role: "user", content: "a", timestamp: 1 }]);
    await service.saveHistory("/repo/b", [{ role: "user", content: "b", timestamp: 2 }]);

    await service.clearHistory("/repo/a");

    expect(await service.getHistory("/repo/a")).toEqual([]);
    expect(await service.getHistory("/repo/b")).toHaveLength(1);
  });

  test("caps stored messages per repository", async () => {
    const { service } = createService(3);
    const messages: ChatMessage[] = Array.from({ length: 5 }, (_, i) => ({
      role: "user",
      content: `msg ${i}`,
      timestamp: i,
    }));
    await service.saveHistory("/repo/a", messages);
    const stored = await service.getHistory("/repo/a");
    expect(stored).toHaveLength(3);
    expect(stored.map((m) => m.content)).toEqual(["msg 2", "msg 3", "msg 4"]);
  });

  test("sanitizes malformed messages and steps", async () => {
    const { service } = createService();
    await service.saveHistory("/repo/a", [
      { role: "system", content: "nope", timestamp: 1 } as any,
      { role: "user", content: 42, timestamp: 2 } as any,
      null as any,
      { role: "user", content: "ok", timestamp: "bad" as any },
      {
        role: "agent",
        content: "done",
        timestamp: 3,
        steps: [
          { step: 1, tool: "t", status: "error", durationMs: 5, error: "boom" },
          { step: "x", tool: "bad" } as any,
        ],
      },
    ]);

    const stored = await service.getHistory("/repo/a");
    expect(stored).toHaveLength(2);
    expect(stored[0].role).toBe("user");
    expect(typeof stored[0].timestamp).toBe("number");
    expect(stored[1].steps).toEqual([
      { step: 1, tool: "t", status: "error", durationMs: 5, error: "boom" },
    ]);
  });

  test("recovers from a corrupt history file", async () => {
    const { service, dir } = createService();
    writeFileSync(join(dir, "chat-history.json"), "{ not valid json", "utf8");
    expect(await service.getHistory("/repo/a")).toEqual([]);
    await service.saveHistory("/repo/a", [{ role: "user", content: "hi", timestamp: 1 }]);
    expect(await service.getHistory("/repo/a")).toHaveLength(1);
    expect(JSON.parse(readFileSync(join(dir, "chat-history.json"), "utf8"))).toBeTruthy();
  });
});
