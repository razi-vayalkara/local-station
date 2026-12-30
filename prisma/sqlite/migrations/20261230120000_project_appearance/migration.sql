-- NULL marks projects that can still import a pre-upgrade browser preference.
ALTER TABLE "Project" ADD COLUMN "icon" TEXT;
ALTER TABLE "Project" ADD COLUMN "iconColor" TEXT;
