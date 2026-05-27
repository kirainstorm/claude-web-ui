// API configuration - uses relative paths with Vite proxy in development
export const API_CONFIG = {
  ENDPOINTS: {
    CHAT: "/api/chat",
    ABORT: "/api/abort",
    PROJECTS: "/api/projects",
    HISTORIES: "/api/projects",
    CONVERSATIONS: "/api/projects",
  },
} as const;

// Helper function to get full API URL
export const getApiUrl = (endpoint: string) => {
  return endpoint;
};

// Helper function to get abort URL
export const getAbortUrl = (chatId: string, requestId: string) => {
  return `${API_CONFIG.ENDPOINTS.ABORT}/${chatId}/${requestId}`;
};

// Helper function to get chat URL
export const getChatUrl = (chatId: string) => {
  return `${API_CONFIG.ENDPOINTS.CHAT}/${chatId}`;
};

// Helper function to get projects URL
export const getProjectsUrl = () => {
  return API_CONFIG.ENDPOINTS.PROJECTS;
};

// Helper function to get histories URL
export const getHistoriesUrl = (projectPath: string) => {
  const encodedPath = encodeURIComponent(projectPath);
  return `${API_CONFIG.ENDPOINTS.HISTORIES}/${encodedPath}/histories`;
};

// Helper function to get files URL
export const getFilesUrl = (path: string) => {
  return `/api/files/list?path=${encodeURIComponent(path)}`;
};

// Helper function to get file read URL
export const getFileReadUrl = (path: string) => {
  return `/api/files/read?path=${encodeURIComponent(path)}`;
};

// File management endpoints
export const getMkdirUrl = () => "/api/files/mkdir";
export const getDeleteUrl = (path: string) =>
  `/api/files?path=${encodeURIComponent(path)}`;
export const getCreateFileUrl = () => "/api/files/create";
export const getUploadUrl = () => "/api/files/upload";
export const getDownloadUrl = (path: string) =>
  `/api/files/download?path=${encodeURIComponent(path)}`;

// Helper function to get conversation URL
export const getConversationUrl = (
  encodedProjectName: string,
  sessionId: string,
) => {
  return `${API_CONFIG.ENDPOINTS.CONVERSATIONS}/${encodedProjectName}/histories/${sessionId}`;
};
