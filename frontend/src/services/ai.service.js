import api from './api';

export const sendAiChatApi = async ({ message, conversationHistory = [] }) => {
  const response = await api.post('/ai/chat', {
    message,
    conversationHistory,
  });
  return response.data;
};

export const approveAiTransferApi = async ({ confirmationToken }) => {
  const response = await api.post('/ai/approve-transfer', {
    confirmationToken,
  });
  return response.data;
};
