-- SQLite cannot extend a CHECK in place. The application migration runner
-- disables cascades before BEGIN and checks foreign keys before committing.
PRAGMA foreign_keys=OFF;
CREATE TABLE "Service_new" (
  "id" TEXT NOT NULL PRIMARY KEY CHECK (id GLOB '????????-????-????-????-????????????' AND length(replace(id, '-', '')) = 32 AND replace(id, '-', '') NOT GLOB '*[^0-9a-f]*'),
  "projectId" TEXT NOT NULL,
  "name" TEXT NOT NULL CHECK (length(name) <= 120 AND length(trim(name, char(9,10,11,12,13,32))) > 0),
  "category" TEXT NOT NULL CHECK (category IN ('FRONTEND','BACKEND','FULL_STACK','WORKER','DATABASE','CUSTOM')),
  "workingDirectory" TEXT NOT NULL CHECK (length(trim(workingDirectory, char(9,10,11,12,13,32))) > 0),
  "executable" TEXT NOT NULL CHECK (length(trim(executable, char(9,10,11,12,13,32))) > 0),
  "arguments" JSONB NOT NULL DEFAULT '[]' CHECK (json_valid(arguments, 9) AND json_type(arguments) = 'array'),
  "configuredPort" INTEGER CHECK (configuredPort IS NULL OR (typeof(configuredPort) = 'integer' AND configuredPort BETWEEN 1 AND 65535)),
  "portStrategy" TEXT NOT NULL DEFAULT 'MONITOR_ONLY',
  "portEnvironmentVariable" TEXT CHECK (length(portEnvironmentVariable) <= 120),
  "portArguments" JSONB NOT NULL DEFAULT '[]' CHECK (json_valid(portArguments, 9) AND json_type(portArguments) = 'array'),
  "developmentRevision" INTEGER NOT NULL DEFAULT 0,
  "testingRevision" INTEGER NOT NULL DEFAULT 0,
  "createdAt" DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "Service_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Service_port_configuration" CHECK (
    (portStrategy = 'MONITOR_ONLY' AND portEnvironmentVariable IS NULL AND json_array_length(portArguments) = 0)
    OR (portStrategy = 'ENVIRONMENT_VARIABLE' AND configuredPort IS NOT NULL AND portEnvironmentVariable IS NOT NULL
      AND substr(portEnvironmentVariable, 1, 1) GLOB '[A-Za-z_]' AND portEnvironmentVariable NOT GLOB '*[^A-Za-z0-9_]*'
      AND json_array_length(portArguments) = 0)
    OR (portStrategy = 'COMMAND_ARGUMENT' AND configuredPort IS NOT NULL AND portEnvironmentVariable IS NULL
      AND json_array_length(portArguments) > 0)
  )
);

INSERT INTO "Service_new" SELECT * FROM "Service";
DROP TABLE "Service";
ALTER TABLE "Service_new" RENAME TO "Service";
CREATE UNIQUE INDEX "Service_projectId_name_key" ON "Service"("projectId", "name");
CREATE INDEX "Service_projectId_category_idx" ON "Service"("projectId", "category");

CREATE TRIGGER "Service_arguments_insert" BEFORE INSERT ON "Service"
WHEN EXISTS (SELECT 1 FROM json_each(NEW."arguments") WHERE type <> 'text')
  OR EXISTS (SELECT 1 FROM json_each(NEW."portArguments") WHERE type <> 'text')
BEGIN SELECT RAISE(ABORT, 'Service arguments must be strings'); END;

CREATE TRIGGER "Service_arguments_update" BEFORE UPDATE OF "arguments", "portArguments" ON "Service"
WHEN EXISTS (SELECT 1 FROM json_each(NEW."arguments") WHERE type <> 'text')
  OR EXISTS (SELECT 1 FROM json_each(NEW."portArguments") WHERE type <> 'text')
BEGIN SELECT RAISE(ABORT, 'Service arguments must be strings'); END;

PRAGMA foreign_keys=ON;
