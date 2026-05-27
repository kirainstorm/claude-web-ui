import { Context } from "hono";
import {
  readDir,
  readTextFile,
  readBinaryFile,
  stat,
  exists,
  mkdir,
  remove,
  writeTextFile,
  writeBinaryFile,
} from "../utils/fs.ts";
import { logger } from "../utils/logger.ts";
import { basename } from "node:path";

export interface FileEntry {
  name: string;
  isFile: boolean;
  isDirectory: boolean;
  isSymlink: boolean;
}

export interface FilesResponse {
  path: string;
  entries: FileEntry[];
}

/**
 * Handles GET /api/files/list requests
 * Lists files and directories at the given path
 */
export async function handleFilesRequest(c: Context) {
  try {
    const path = c.req.query("path");
    if (!path) {
      return c.json({ error: "Missing path parameter" }, 400);
    }

    const dirExists = await exists(path);
    if (!dirExists) {
      return c.json({ error: "Directory not found" }, 404);
    }

    const entries: FileEntry[] = [];
    for await (const entry of readDir(path)) {
      // Skip hidden files/directories
      if (entry.name.startsWith(".")) continue;
      entries.push(entry);
    }

    // Sort: directories first, then files, alphabetical
    entries.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) {
        return a.isDirectory ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });

    const response: FilesResponse = { path, entries };
    return c.json(response);
  } catch (error) {
    logger.api.error("Error reading directory: {error}", { error });
    return c.json({ error: "Failed to read directory" }, 500);
  }
}

export interface FileReadResponse {
  path: string;
  content: string;
  size: number;
}

/**
 * Handles GET /api/files/read requests
 * Reads and returns the content of a file
 */
export async function handleFileReadRequest(c: Context) {
  try {
    const path = c.req.query("path");
    if (!path) {
      return c.json({ error: "Missing path parameter" }, 400);
    }

    const fileExists = await exists(path);
    if (!fileExists) {
      return c.json({ error: "File not found" }, 404);
    }

    const fileStat = await stat(path);
    if (fileStat.isDirectory) {
      return c.json({ error: "Path is a directory" }, 400);
    }

    const content = await readTextFile(path);
    const response: FileReadResponse = { path, content, size: fileStat.size };
    return c.json(response);
  } catch (error) {
    logger.api.error("Error reading file: {error}", { error });
    return c.json({ error: "Failed to read file" }, 500);
  }
}

/**
 * Validates a path is safe (absolute, no traversal)
 */
function validatePath(p: string): boolean {
  if (!p || !p.startsWith("/")) return false;
  const segments = p.split("/");
  for (const seg of segments) {
    if (seg === "..") return false;
  }
  return true;
}

/**
 * Handles POST /api/files/mkdir requests
 * Creates a new directory at the given path
 */
export async function handleMkdirRequest(c: Context) {
  try {
    const { path } = await c.req.json();
    if (!path || !validatePath(path)) {
      return c.json({ error: "Invalid path" }, 400);
    }

    if (await exists(path)) {
      return c.json({ error: "Path already exists" }, 409);
    }

    await mkdir(path);
    logger.api.info("Created directory: {path}", { path });
    return c.json({ success: true, path });
  } catch (error) {
    logger.api.error("Error creating directory: {error}", { error });
    return c.json({ error: "Failed to create directory" }, 500);
  }
}

/**
 * Handles DELETE /api/files requests
 * Deletes a file or directory at the given path
 */
export async function handleDeleteRequest(c: Context) {
  try {
    const path = c.req.query("path");
    if (!path || !validatePath(path)) {
      return c.json({ error: "Invalid path" }, 400);
    }

    if (!(await exists(path))) {
      return c.json({ error: "Path not found" }, 404);
    }

    await remove(path);
    logger.api.info("Deleted: {path}", { path });
    return c.json({ success: true, path });
  } catch (error) {
    logger.api.error("Error deleting: {error}", { error });
    return c.json({ error: "Failed to delete" }, 500);
  }
}

/**
 * Handles POST /api/files/create requests
 * Creates an empty file at the given path
 */
export async function handleCreateFileRequest(c: Context) {
  try {
    const { path } = await c.req.json();
    if (!path || !validatePath(path)) {
      return c.json({ error: "Invalid path" }, 400);
    }

    if (await exists(path)) {
      return c.json({ error: "Path already exists" }, 409);
    }

    await writeTextFile(path, "");
    logger.api.info("Created file: {path}", { path });
    return c.json({ success: true, path });
  } catch (error) {
    logger.api.error("Error creating file: {error}", { error });
    return c.json({ error: "Failed to create file" }, 500);
  }
}

/**
 * Handles POST /api/files/upload requests
 * Uploads a file to the specified directory
 */
export async function handleUploadRequest(c: Context) {
  try {
    const body = await c.req.parseBody();
    const file = body["file"] as File | undefined;
    const directory = body["directory"] as string | undefined;

    if (!file) {
      return c.json({ error: "No file provided" }, 400);
    }
    if (!directory || !validatePath(directory)) {
      return c.json({ error: "Invalid directory" }, 400);
    }

    const fileName = file.name || "untitled";
    const filePath = `${directory}/${fileName}`;

    const fileData = new Uint8Array(await file.arrayBuffer());
    await writeBinaryFile(filePath, fileData);
    logger.api.info("Uploaded file: {path} ({size} bytes)", {
      path: filePath,
      size: fileData.length,
    });
    return c.json({ success: true, path: filePath });
  } catch (error) {
    logger.api.error("Error uploading file: {error}", { error });
    return c.json({ error: "Failed to upload file" }, 500);
  }
}

/**
 * Handles GET /api/files/download requests
 * Downloads a file as an attachment
 */
export async function handleDownloadRequest(c: Context) {
  try {
    const path = c.req.query("path");
    if (!path || !validatePath(path)) {
      return c.json({ error: "Invalid path" }, 400);
    }

    if (!(await exists(path))) {
      return c.json({ error: "File not found" }, 404);
    }

    const fileStat = await stat(path);
    if (fileStat.isDirectory) {
      return c.json({ error: "Cannot download a directory" }, 400);
    }

    const content = await readBinaryFile(path);
    const fileName = basename(path);

    return new Response(content as unknown as BodyInit, {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${encodeURIComponent(fileName)}"`,
        "Content-Length": String(fileStat.size),
      },
    });
  } catch (error) {
    logger.api.error("Error downloading file: {error}", { error });
    return c.json({ error: "Failed to download file" }, 500);
  }
}
