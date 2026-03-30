import { useEffect } from 'react';

type MessageHandler = (message: { type: string; payload?: unknown }) => void;

export function useMessages(handler: MessageHandler): void {
  useEffect(() => {
    const listener = (message: { type: string; payload?: unknown }) => {
      handler(message);
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => {
      chrome.runtime.onMessage.removeListener(listener);
    };
  }, [handler]);
}
