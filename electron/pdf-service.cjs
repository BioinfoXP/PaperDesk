const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
/** Persistent JSONL workers: extraction cannot block page and figure navigation. */
class PDFService {
  constructor(command, args = []) {
    this.command = command;
    this.args = args;
    this.lanes = new Map();
  }
  request(req) {
    const key = req.op === "extract" ? "extract" : "render";
    let lane = this.lanes.get(key);
    if (!lane) lane = this.start(key);
    return new Promise((resolve, reject) => {
      lane.queue.push({ req, resolve, reject, id: randomUUID() });
      this.next(lane);
    });
  }
  start(key) {
    const child = spawn(this.command, [...this.args, "--serve"], {
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: "utf-8" },
    });
    const lane = {
      key,
      child,
      queue: [],
      active: null,
      buffer: "",
      dead: false,
    };
    this.lanes.set(key, lane);
    const fail = (e) => {
      if (lane.dead) return;
      lane.dead = true;
      clearTimeout(lane.timer);
      lane.active?.reject(e);
      for (const task of lane.queue) task.reject(e);
      lane.queue = [];
      lane.active = null;
      if (this.lanes.get(key) === lane) this.lanes.delete(key);
      child.kill();
    };
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      lane.buffer += chunk;
      if (lane.buffer.length > 50000000) {
        fail(Error("PDF 内容过大"));
        return;
      }
      let index;
      while ((index = lane.buffer.indexOf("\n")) >= 0) {
        const line = lane.buffer.slice(0, index).trim();
        lane.buffer = lane.buffer.slice(index + 1);
        if (!line) continue;
        let result;
        try {
          result = JSON.parse(line);
        } catch {
          fail(Error("PDF 进程返回了无效数据"));
          return;
        }
        const task = lane.active;
        if (!task || task.id !== result.requestId) continue;
        clearTimeout(lane.timer);
        lane.active = null;
        result.ok
          ? task.resolve(result.result)
          : task.reject(Error(result.error || "PDF 处理失败"));
        this.next(lane);
      }
    });
    child.stderr.on("data", () => {});
    child.stdin.on("error", () => fail(Error("PDF 进程输入中断")));
    child.on("error", (e) => fail(e));
    child.on("close", () => fail(Error("PDF 进程已结束，请重试")));
    lane.fail = fail;
    return lane;
  }
  next(lane) {
    if (lane.dead || lane.active || !lane.queue.length) return;
    const task = lane.queue.shift();
    lane.active = task;
    lane.timer = setTimeout(
      () => lane.fail(Error("PDF 处理超时，请重试")),
      240000,
    );
    lane.child.stdin.write(
      JSON.stringify({ ...task.req, requestId: task.id }) + "\n",
    );
  }
  close() {
    for (const lane of [...this.lanes.values()]) lane.fail(Error("程序已关闭"));
  }
}
module.exports = { PDFService };
