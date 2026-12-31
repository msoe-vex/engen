import { describe, expect, it, vi } from "vitest";
import { CloudTasksJobDispatch } from "../src/jobs/cloudTasksJobDispatch.js";
import { PubSubJobDispatch } from "../src/jobs/pubsubJobDispatch.js";

const config = {
  projectId: "project", location: "region", serviceAccountEmail: "tasks@example.com",
  deadlineSeconds: 600, workers: { compile: { queue: "compile", url: "https://worker.example.com" } },
};
const job = { jobId: "job1", orgId: "org", notebookId: "notebook", type: "compile", payload: { private: "not in task" } };

function setup() {
  const client = {
    queuePath: vi.fn((project: string, location: string, queue: string) => `${project}/${location}/${queue}`),
    taskPath: vi.fn((project: string, location: string, queue: string, task: string) => `${project}/${location}/${queue}/${task}`),
    createTask: vi.fn(async (_request: unknown) => {}),
  };
  return { client, dispatch: new CloudTasksJobDispatch(config, client) };
}

describe("Cloud Tasks dispatch", () => {
  it("does not send backup jobs to the legacy transport without a worker", () => {
    expect(new PubSubJobDispatch().supports("backup.export")).toBe(false);
    expect(new PubSubJobDispatch().supports("backup.import")).toBe(false);
  });

  it("sends only the job envelope with an authenticated HTTP target", async () => {
    const { client, dispatch } = setup();
    await dispatch.enqueue(job);
    const request = client.createTask.mock.calls[0][0] as any;
    expect(request.parent).toBe("project/region/compile");
    expect(request.task.httpRequest.url).toBe("https://worker.example.com/internal/jobs/run");
    expect(request.task.httpRequest.oidcToken).toEqual({ serviceAccountEmail: "tasks@example.com", audience: "https://worker.example.com" });
    expect(request.task.dispatchDeadline.seconds).toBe(600);
    expect(JSON.parse(request.task.httpRequest.body.toString())).toEqual({ version: 1, jobId: "job1", orgId: "org", notebookId: "notebook", type: "compile" });
    expect(JSON.stringify(request)).not.toContain("not in task");
    await dispatch.enqueue(job);
    expect((client.createTask.mock.calls[1][0] as any).task.name).toBe(request.task.name);
    const shared = new CloudTasksJobDispatch({ ...config, audience: "engen-cloud-tasks" }, client);
    await shared.enqueue(job);
    expect((client.createTask.mock.calls[2][0] as any).task.httpRequest.oidcToken.audience).toBe("engen-cloud-tasks");
  });

  it("treats an existing task as success and sanitizes other errors", async () => {
    const { client, dispatch } = setup();
    client.createTask.mockRejectedValueOnce({ code: 6 });
    await expect(dispatch.enqueue(job)).resolves.toBeUndefined();
    client.createTask.mockRejectedValueOnce(new Error("sensitive upstream detail"));
    await expect(dispatch.enqueue(job)).rejects.toMatchObject({ code: "job_worker_error", message: "Could not dispatch worker job" });
  });

  it("rejects credentials until a secure handoff is available", async () => {
    const { client, dispatch } = setup();
    await expect(dispatch.enqueue({ ...job, payload: { byok: { apiKey: "secret" } } })).rejects.toMatchObject({ code: "job_credentials_unavailable" });
    expect(client.createTask).not.toHaveBeenCalled();
  });

  it("validates worker URLs and dispatch deadlines", () => {
    expect(() => new CloudTasksJobDispatch({ ...config, deadlineSeconds: 1801 })).toThrow();
    expect(() => new CloudTasksJobDispatch({ ...config, workers: { compile: { queue: "q", url: "http://worker" } } })).toThrow();
    expect(() => new CloudTasksJobDispatch({ ...config, workers: { unknown: { queue: "q", url: "https://worker" } } })).toThrow();
    expect(setup().dispatch.supports("toString")).toBe(false);
  });
});
