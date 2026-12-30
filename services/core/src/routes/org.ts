import type { FastifyInstance } from "fastify";
import type { StoragePort } from "../storage/storagePort.js";
import type { NotificationPort } from "../notifications/notificationPort.js";
import { registerOrgsRoutes } from "./orgs.js";
import { registerNotebooksRoutes } from "./notebooks.js";
import { registerEntriesRoutes } from "./entries.js";
import { registerAssetsRoutes } from "./assets.js";
import { registerExportsRoutes } from "./exports.js";
import { registerBackupRoutes } from "./backup.js";

export async function registerOrgRoutes(
  app: FastifyInstance,
  storage: StoragePort,
  notifications: NotificationPort
) {
  await registerOrgsRoutes(app, storage, notifications);
  await registerNotebooksRoutes(app, storage, notifications);
  await registerEntriesRoutes(app, storage, notifications);
  await registerAssetsRoutes(app, storage, notifications);
  await registerExportsRoutes(app, storage, notifications);
  await registerBackupRoutes(app, storage);
}
