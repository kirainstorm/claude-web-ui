import { Context } from "hono";
import type { ProjectInfo, ProjectsResponse } from "../../shared/types.ts";
import { getEncodedProjectName } from "../history/pathUtils.ts";
import { logger } from "../utils/logger.ts";
import { readTextFile, writeTextFile, exists, mkdir } from "../utils/fs.ts";
import { getHomeDir } from "../utils/os.ts";

/**
 * Compute the encoded project name for a given path.
 * Used when the history directory may not exist yet (new projects).
 */
function encodeProjectPath(projectPath: string): string {
  const normalizedPath = projectPath.replace(/\/$/, "");
  return normalizedPath.replace(/[/\\:._]/g, "-");
}

/**
 * Handles GET /api/projects requests
 * Retrieves list of available project directories from Claude configuration
 */
export async function handleProjectsRequest(c: Context) {
  try {
    const homeDir = getHomeDir();
    if (!homeDir) {
      return c.json({ error: "Home directory not found" }, 500);
    }

    const claudeConfigPath = `${homeDir}/.claude.json`;

    try {
      const configContent = await readTextFile(claudeConfigPath);
      const config = JSON.parse(configContent);

      if (config.projects && typeof config.projects === "object") {
        const projectPaths = Object.keys(config.projects);

        const projects: ProjectInfo[] = [];
        for (const path of projectPaths) {
          const encodedName =
            (await getEncodedProjectName(path)) || encodeProjectPath(path);
          projects.push({ path, encodedName });
        }

        const response: ProjectsResponse = { projects };
        return c.json(response);
      } else {
        const response: ProjectsResponse = { projects: [] };
        return c.json(response);
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes("No such file")) {
        const response: ProjectsResponse = { projects: [] };
        return c.json(response);
      }
      throw error;
    }
  } catch (error) {
    logger.api.error("Error reading projects: {error}", { error });
    return c.json({ error: "Failed to read projects" }, 500);
  }
}

/**
 * Validates a project name for safe directory creation.
 * Only allows names that can be safely created under the home directory.
 */
function validateProjectName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Project name cannot be empty";
  if (trimmed.length > 255) return "Project name is too long";
  // Must not contain path separators or traversal
  if (/[\/\\]/.test(trimmed))
    return "Project name must not contain path separators";
  if (
    trimmed === ".." ||
    trimmed.startsWith("..") ||
    trimmed.includes("/../") ||
    trimmed.includes("\\..\\")
  ) {
    return "Invalid project name";
  }
  // Only allow safe filesystem characters
  if (!/^[a-zA-Z0-9_\-. ]+$/.test(trimmed)) {
    return "Project name contains invalid characters";
  }
  return null;
}

/**
 * Handles POST /api/projects requests
 * Creates a new project directory under the user's home directory
 */
export async function handleCreateProjectRequest(c: Context) {
  try {
    const homeDir = getHomeDir();
    if (!homeDir) {
      return c.json({ error: "Home directory not found" }, 500);
    }

    const body = await c.req.json();
    const name = body.name as string | undefined;

    if (!name || typeof name !== "string") {
      return c.json({ error: "Project name is required" }, 400);
    }

    const validationError = validateProjectName(name);
    if (validationError) {
      return c.json({ error: validationError }, 400);
    }

    const trimmed = name.trim();
    const projectPath = `${homeDir}/${trimmed}`;

    // Check if already exists
    if (await exists(projectPath)) {
      return c.json(
        { error: "A file or directory with that name already exists" },
        409,
      );
    }

    // Create the project directory
    await mkdir(projectPath);

    // Register in ~/.claude.json
    const claudeConfigPath = `${homeDir}/.claude.json`;
    let config: Record<string, unknown> = {};
    try {
      const existing = await readTextFile(claudeConfigPath);
      config = JSON.parse(existing);
    } catch {
      // File doesn't exist or can't be parsed, start fresh
    }

    if (!config.projects || typeof config.projects !== "object") {
      config.projects = {};
    }
    (config.projects as Record<string, unknown>)[projectPath] = {};

    await writeTextFile(
      claudeConfigPath,
      JSON.stringify(config, null, 2) + "\n",
    );

    const encodedName = encodeProjectPath(projectPath);

    logger.api.info("Created project: {path}", { path: projectPath });

    const project: ProjectInfo = { path: projectPath, encodedName };
    return c.json(project, 201);
  } catch (error) {
    logger.api.error("Error creating project: {error}", { error });
    return c.json({ error: "Failed to create project" }, 500);
  }
}
