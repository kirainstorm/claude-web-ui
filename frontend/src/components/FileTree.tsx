import { useState, useCallback, useEffect, useRef } from "react";
import {
  FolderIcon,
  FolderOpenIcon,
  DocumentIcon,
  ChevronRightIcon,
  ArrowUpTrayIcon,
  ArrowDownTrayIcon,
  ArrowPathIcon,
  TrashIcon,
  DocumentPlusIcon,
  FolderPlusIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import {
  getFilesUrl,
  getMkdirUrl,
  getDeleteUrl,
  getCreateFileUrl,
  getUploadUrl,
  getDownloadUrl,
} from "../config/api";

interface FileEntry {
  name: string;
  isFile: boolean;
  isDirectory: boolean;
  isSymlink: boolean;
}

interface TreeNode {
  name: string;
  path: string;
  isDirectory: boolean;
  children: string[] | null;
  loading: boolean;
}

interface FileTreeProps {
  workingDirectory: string;
  isOpen: boolean;
  onToggle: () => void;
  onFileOpen: (path: string) => void;
}

interface ContextMenuState {
  x: number;
  y: number;
  node: TreeNode;
}

type DialogType = "mkdir" | "createFile" | "delete" | null;
interface DialogState {
  type: DialogType;
  node: TreeNode | null;
}

function TreeNodeItem({
  node,
  depth,
  nodeMap,
  selectedPath,
  onToggle,
  onSelect,
  onFileOpen,
  onContextMenu,
}: {
  node: TreeNode;
  depth: number;
  nodeMap: Map<string, TreeNode>;
  selectedPath: string;
  onToggle: (path: string) => void;
  onSelect: (path: string) => void;
  onFileOpen: (path: string) => void;
  onContextMenu: (e: React.MouseEvent, node: TreeNode) => void;
}) {
  const isExpanded = node.children !== null;
  const isSelected = node.path === selectedPath;

  const handleClick = () => {
    onSelect(node.path);
    if (node.isDirectory) {
      onToggle(node.path);
    }
  };

  const handleDoubleClick = () => {
    if (!node.isDirectory) {
      onFileOpen(node.path);
    }
  };

  return (
    <div>
      <div
        className={`flex items-center gap-1 px-2 py-0.5 cursor-pointer rounded-sm text-sm transition-colors ${
          isSelected
            ? "bg-blue-100 dark:bg-blue-900/40 text-blue-800 dark:text-blue-200"
            : "hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300"
        }`}
        style={{ paddingLeft: `${depth * 16 + 8}px` }}
        onClick={handleClick}
        onDoubleClick={handleDoubleClick}
        onContextMenu={(e) => onContextMenu(e, node)}
        role={node.isDirectory ? "button" : undefined}
        tabIndex={node.isDirectory ? 0 : -1}
        aria-expanded={node.isDirectory ? isExpanded : undefined}
      >
        {node.isDirectory && (
          <ChevronRightIcon
            className={`w-3 h-3 text-slate-400 flex-shrink-0 transition-transform ${
              isExpanded ? "rotate-90" : ""
            }`}
          />
        )}
        {node.isDirectory ? (
          isExpanded ? (
            <FolderOpenIcon className="w-4 h-4 text-amber-500 flex-shrink-0" />
          ) : (
            <FolderIcon className="w-4 h-4 text-amber-500 flex-shrink-0" />
          )
        ) : (
          <DocumentIcon className="w-4 h-4 text-slate-400 flex-shrink-0" />
        )}
        <span className="truncate">{node.name}</span>
        {node.loading && (
          <span className="w-3 h-3 border border-slate-300 border-t-slate-600 rounded-full animate-spin flex-shrink-0" />
        )}
      </div>
      {isExpanded &&
        node.children?.map((childPath) => {
          const childNode = nodeMap.get(childPath);
          if (!childNode) return null;
          return (
            <TreeNodeItem
              key={childPath}
              node={childNode}
              depth={depth + 1}
              nodeMap={nodeMap}
              selectedPath={selectedPath}
              onToggle={onToggle}
              onSelect={onSelect}
              onFileOpen={onFileOpen}
              onContextMenu={onContextMenu}
            />
          );
        })}
    </div>
  );
}

export function FileTree({
  workingDirectory,
  isOpen,
  onToggle,
  onFileOpen,
}: FileTreeProps) {
  const [nodeMap, setNodeMap] = useState<Map<string, TreeNode>>(new Map());
  const [rootPath, setRootPath] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(new Set());
  const [selectedPath, setSelectedPath] = useState<string>("");
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [dialog, setDialog] = useState<DialogState>({
    type: null,
    node: null,
  });
  const [dialogValue, setDialogValue] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const [uploadTargetDir, setUploadTargetDir] = useState<string>("");

  const loadChildren = useCallback(
    async (path: string): Promise<TreeNode[]> => {
      const response = await fetch(getFilesUrl(path));
      if (!response.ok) {
        setError(`Failed to load: ${response.statusText}`);
        return [];
      }
      const data = await response.json();
      return data.entries.map((entry: FileEntry) => ({
        name: entry.name,
        path: `${path}/${entry.name}`,
        isDirectory: entry.isDirectory,
        children: null,
        loading: false,
      }));
    },
    [],
  );

  const doRefresh = useCallback(async () => {
    setError(null);
    setActionError(null);
    const children = await loadChildren(workingDirectory);
    const root: TreeNode = {
      name: workingDirectory.split("/").pop() || workingDirectory,
      path: workingDirectory,
      isDirectory: true,
      children: children.map((c) => c.path),
      loading: false,
    };
    const map = new Map<string, TreeNode>();
    map.set(workingDirectory, root);
    for (const child of children) {
      map.set(child.path, child);
    }
    const expandQueue = [...expandedPaths];
    const keepExpanded = new Set<string>();
    while (expandQueue.length > 0) {
      const dirPath = expandQueue.shift()!;
      if (dirPath === workingDirectory) {
        keepExpanded.add(dirPath);
        continue;
      }
      const parentPath = dirPath.substring(0, dirPath.lastIndexOf("/"));
      if (!parentPath || !expandedPaths.has(parentPath)) continue;
      keepExpanded.add(dirPath);
      const childNodes = await loadChildren(dirPath);
      const dirNode = map.get(dirPath);
      if (dirNode) {
        dirNode.children = childNodes.map((c) => c.path);
        for (const child of childNodes) {
          map.set(child.path, child);
        }
      }
    }
    keepExpanded.add(workingDirectory);
    setNodeMap(map);
    setRootPath(workingDirectory);
    setExpandedPaths(keepExpanded);
  }, [workingDirectory, expandedPaths, loadChildren]);

  // Load root directory on mount / when workingDirectory changes
  useEffect(() => {
    setExpandedPaths(new Set());
    setError(null);
    setActionError(null);
    setSelectedPath(workingDirectory);
    loadChildren(workingDirectory).then((children) => {
      const root: TreeNode = {
        name: workingDirectory.split("/").pop() || workingDirectory,
        path: workingDirectory,
        isDirectory: true,
        children: children.map((c) => c.path),
        loading: false,
      };
      const map = new Map<string, TreeNode>();
      map.set(workingDirectory, root);
      for (const child of children) {
        map.set(child.path, child);
      }
      setNodeMap(map);
      setRootPath(workingDirectory);
    });
  }, [workingDirectory, loadChildren]);

  const handleToggle = useCallback(
    async (path: string) => {
      const currentNode = nodeMap.get(path);
      if (!currentNode || !currentNode.isDirectory) return;

      if (currentNode.children !== null) {
        setNodeMap((prev) => {
          const next = new Map(prev);
          next.set(path, { ...currentNode, children: null });
          return next;
        });
        setExpandedPaths((prev) => {
          const next = new Set(prev);
          next.delete(path);
          return next;
        });
        return;
      }

      setNodeMap((prev) => {
        const next = new Map(prev);
        next.set(path, { ...currentNode, loading: true });
        return next;
      });

      const children = await loadChildren(path);

      setNodeMap((prev) => {
        const next = new Map(prev);
        if (currentNode.children) {
          for (const oldChild of currentNode.children) {
            next.delete(oldChild);
          }
        }
        next.set(path, {
          ...currentNode,
          children: children.map((c) => c.path),
          loading: false,
        });
        for (const child of children) {
          next.set(child.path, child);
        }
        return next;
      });
      setExpandedPaths((prev) => new Set(prev).add(path));
    },
    [nodeMap, loadChildren],
  );

  const handleSelect = useCallback((path: string) => {
    setSelectedPath(path);
  }, []);

  const handleContextMenu = useCallback(
    (e: React.MouseEvent, node: TreeNode) => {
      e.preventDefault();
      setSelectedPath(node.path);
      setContextMenu({ x: e.clientX, y: e.clientY, node });
    },
    [],
  );

  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  // Resolve the effective target directory for toolbar actions
  const getTargetDir = useCallback((): TreeNode => {
    const effectivePath = selectedPath || workingDirectory;
    const node = nodeMap.get(effectivePath);
    if (node && node.isDirectory) return node;
    // If selected is a file, use its parent
    const parentPath = effectivePath.substring(
      0,
      effectivePath.lastIndexOf("/"),
    );
    const parentNode = nodeMap.get(parentPath);
    if (parentNode && parentNode.isDirectory) return parentNode;
    // Fallback to root
    return (
      nodeMap.get(workingDirectory) ||
      ({ path: workingDirectory, isDirectory: true } as TreeNode)
    );
  }, [selectedPath, workingDirectory, nodeMap]);

  const openDialog = useCallback(
    (type: DialogType, node: TreeNode | null) => {
      setDialog({ type, node });
      setDialogValue("");
      setActionError(null);
      closeContextMenu();
    },
    [closeContextMenu],
  );

  const closeDialog = useCallback(() => {
    setDialog({ type: null, node: null });
    setDialogValue("");
  }, []);

  const handleDialogSubmit = useCallback(async () => {
    if (!dialog.type || !dialog.node) return;

    const parentDir = dialog.node.isDirectory
      ? dialog.node.path
      : dialog.node.path.substring(0, dialog.node.path.lastIndexOf("/"));

    if (dialog.type === "mkdir") {
      const path = `${parentDir}/${dialogValue}`;
      const res = await fetch(getMkdirUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path }),
      });
      if (!res.ok) {
        const err = await res.json();
        setActionError(err.error || "Failed to create folder");
        return;
      }
    } else if (dialog.type === "createFile") {
      const path = `${parentDir}/${dialogValue}`;
      const res = await fetch(getCreateFileUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path }),
      });
      if (!res.ok) {
        const err = await res.json();
        setActionError(err.error || "Failed to create file");
        return;
      }
    } else if (dialog.type === "delete") {
      const res = await fetch(getDeleteUrl(dialog.node.path), {
        method: "DELETE",
      });
      if (!res.ok) {
        const err = await res.json();
        setActionError(err.error || "Failed to delete");
        return;
      }
    }

    closeDialog();
    await doRefresh();
  }, [dialog, dialogValue, closeDialog, doRefresh]);

  const handleUploadClick = useCallback(
    (targetDir?: string) => {
      const dir = targetDir || getTargetDir().path;
      setUploadTargetDir(dir);
      uploadInputRef.current?.click();
      closeContextMenu();
    },
    [getTargetDir, closeContextMenu],
  );

  const handleUploadChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;

      const formData = new FormData();
      formData.append("file", file);
      formData.append("directory", uploadTargetDir);

      const res = await fetch(getUploadUrl(), {
        method: "POST",
        body: formData,
      });
      if (res.ok) {
        await doRefresh();
      } else {
        const err = await res.json();
        setActionError(err.error || "Upload failed");
      }

      if (uploadInputRef.current) {
        uploadInputRef.current.value = "";
      }
    },
    [uploadTargetDir, doRefresh],
  );

  const handleDownload = useCallback(
    (path: string) => {
      window.open(getDownloadUrl(path), "_blank");
      closeContextMenu();
    },
    [closeContextMenu],
  );

  // Close context menu on outside click
  useEffect(() => {
    if (!contextMenu) return;
    const handler = () => closeContextMenu();
    document.addEventListener("click", handler);
    return () => document.removeEventListener("click", handler);
  }, [contextMenu, closeContextMenu]);

  if (!isOpen) return null;

  const rootNode = nodeMap.get(rootPath);
  const targetDir = getTargetDir();

  return (
    <div className="flex flex-col h-full border-r border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-200 dark:border-slate-700 flex-shrink-0">
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
          Files
        </span>
        <button
          onClick={onToggle}
          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"
          aria-label="Close file panel"
        >
          <ChevronRightIcon className="w-4 h-4" />
        </button>
      </div>

      {/* Toolbar */}
      <div className="flex items-center gap-0.5 px-2 py-1.5 border-b border-slate-200 dark:border-slate-700 flex-shrink-0">
        <button
          onClick={() => openDialog("mkdir", targetDir)}
          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400"
          aria-label="New folder"
          title={`New folder in ${targetDir.path === workingDirectory ? "root" : targetDir.name}`}
        >
          <FolderPlusIcon className="w-4 h-4" />
        </button>
        <button
          onClick={() => openDialog("createFile", targetDir)}
          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400"
          aria-label="New file"
          title={`New file in ${targetDir.path === workingDirectory ? "root" : targetDir.name}`}
        >
          <DocumentPlusIcon className="w-4 h-4" />
        </button>
        <button
          onClick={() => handleUploadClick()}
          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400"
          aria-label="Upload file"
          title={`Upload to ${targetDir.path === workingDirectory ? "root" : targetDir.name}`}
        >
          <ArrowUpTrayIcon className="w-4 h-4" />
        </button>
        <button
          onClick={doRefresh}
          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400"
          aria-label="Refresh"
          title="Refresh"
        >
          <ArrowPathIcon className="w-4 h-4" />
        </button>
        <input
          ref={uploadInputRef}
          type="file"
          className="hidden"
          onChange={handleUploadChange}
        />
      </div>

      {/* Selected directory breadcrumb */}
      <div className="px-3 py-1 text-[10px] text-slate-400 dark:text-slate-500 border-b border-slate-100 dark:border-slate-800 truncate flex-shrink-0">
        {targetDir.path === workingDirectory
          ? "/"
          : targetDir.path.replace(workingDirectory, "") || "/"}
      </div>

      {/* Tree */}
      <div className="flex-1 overflow-y-auto py-1">
        {error && <div className="px-3 py-2 text-xs text-red-500">{error}</div>}
        {actionError && (
          <div className="px-3 py-2 text-xs text-red-500 flex items-center justify-between">
            <span>{actionError}</span>
            <button
              onClick={() => setActionError(null)}
              className="p-0.5 rounded hover:bg-red-100 dark:hover:bg-red-900/30"
            >
              <XMarkIcon className="w-3 h-3" />
            </button>
          </div>
        )}
        {rootNode ? (
          <TreeNodeItem
            node={rootNode}
            depth={0}
            nodeMap={nodeMap}
            selectedPath={selectedPath}
            onToggle={handleToggle}
            onSelect={handleSelect}
            onFileOpen={onFileOpen}
            onContextMenu={handleContextMenu}
          />
        ) : (
          <div className="flex items-center justify-center py-4">
            <span className="w-4 h-4 border-2 border-slate-300 border-t-slate-600 rounded-full animate-spin" />
          </div>
        )}
      </div>

      {/* Context Menu */}
      {contextMenu && (
        <div
          className="fixed z-50 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg shadow-xl py-1 min-w-[160px]"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.node.isDirectory && (
            <>
              <button
                onClick={() => openDialog("mkdir", contextMenu.node)}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                <FolderPlusIcon className="w-4 h-4" />
                New Folder
              </button>
              <button
                onClick={() => openDialog("createFile", contextMenu.node)}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                <DocumentPlusIcon className="w-4 h-4" />
                New File
              </button>
              <button
                onClick={() => handleUploadClick(contextMenu.node.path)}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                <ArrowUpTrayIcon className="w-4 h-4" />
                Upload Here
              </button>
              <div className="border-t border-slate-200 dark:border-slate-700 my-1" />
            </>
          )}
          {!contextMenu.node.isDirectory && (
            <button
              onClick={() => handleDownload(contextMenu.node.path)}
              className="w-full flex items-center gap-2 px-3 py-1.5 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              <ArrowDownTrayIcon className="w-4 h-4" />
              Download
            </button>
          )}
          <button
            onClick={() => openDialog("delete", contextMenu.node)}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30"
          >
            <TrashIcon className="w-4 h-4" />
            Delete
          </button>
        </div>
      )}

      {/* Dialog Modal */}
      {dialog.type && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/30"
          onClick={closeDialog}
        >
          <div
            className="bg-white dark:bg-slate-800 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 p-4 w-80"
            onClick={(e) => e.stopPropagation()}
          >
            {dialog.type === "delete" ? (
              <>
                <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200 mb-2">
                  Delete
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-400 mb-4">
                  Are you sure you want to delete{" "}
                  <span className="font-mono text-slate-800 dark:text-slate-200">
                    "{dialog.node?.name}"
                  </span>
                  ?
                  {dialog.node?.isDirectory && " All contents will be removed."}
                </p>
                {actionError && (
                  <p className="text-xs text-red-500 mb-3">{actionError}</p>
                )}
                <div className="flex justify-end gap-2">
                  <button
                    onClick={closeDialog}
                    className="px-3 py-1.5 text-sm rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleDialogSubmit}
                    className="px-3 py-1.5 text-sm rounded-lg bg-red-600 hover:bg-red-700 text-white"
                  >
                    Delete
                  </button>
                </div>
              </>
            ) : (
              <>
                <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200 mb-3">
                  {dialog.type === "mkdir" ? "New Folder" : "New File"}
                </h3>
                <div className="text-xs text-slate-500 dark:text-slate-400 mb-1">
                  In:{" "}
                  <span className="font-mono">
                    {dialog.node?.path || workingDirectory}
                  </span>
                </div>
                <input
                  type="text"
                  value={dialogValue}
                  onChange={(e) => setDialogValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleDialogSubmit();
                    if (e.key === "Escape") closeDialog();
                  }}
                  placeholder={
                    dialog.type === "mkdir" ? "folder name" : "file name"
                  }
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 mb-3"
                  autoFocus
                />
                {actionError && (
                  <p className="text-xs text-red-500 mb-3">{actionError}</p>
                )}
                <div className="flex justify-end gap-2">
                  <button
                    onClick={closeDialog}
                    className="px-3 py-1.5 text-sm rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleDialogSubmit}
                    disabled={!dialogValue.trim()}
                    className="px-3 py-1.5 text-sm rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Create
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function FileTreeToggle({
  isOpen,
  onToggle,
}: {
  isOpen: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      onClick={onToggle}
      className="p-1.5 rounded-lg bg-white/80 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 transition-all duration-200 shadow-sm hover:shadow-md flex-shrink-0"
      aria-label={isOpen ? "Close file panel" : "Open file panel"}
      title={isOpen ? "Close file panel" : "Open file panel"}
    >
      <FolderIcon className="w-5 h-5 text-slate-600 dark:text-slate-400" />
    </button>
  );
}
