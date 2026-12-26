
'use client';

import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  Sparkles,
  X,
  Send,
  Bot,
  User,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import type { ChatMessage } from '../types';
const BASE_URL = process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, '');

const CHAT_ENDPOINT = BASE_URL
  ? `${BASE_URL}/api/chat/stream`
  : null;

type SseEvent = {
  event: string;
  data: string;
};

function parseSseEvent(rawEvent: string): SseEvent | null {
  let event = 'message';
  const dataLines: string[] = [];

  for (const line of rawEvent.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) {
      continue;
    }

    const separatorIndex = line.indexOf(':');

    const field =
      separatorIndex === -1
        ? line
        : line.slice(0, separatorIndex);

    let value =
      separatorIndex === -1
        ? ''
        : line.slice(separatorIndex + 1);

    if (value.startsWith(' ')) {
      value = value.slice(1);
    }

    if (field === 'event') {
      event = value;
    }

    if (field === 'data') {
      dataLines.push(value);
    }
  }

  if (dataLines.length === 0) {
    return null;
  }

  return {
    event,
    data: dataLines.join('\n'),
  };
}

export default function AIWidget() {
  const [isOpen, setIsOpen] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      content: 'Hi there! Ask me anything about my experience, projects, or skills.',
    },
  ]);

  const [inputValue, setInputValue] = useState('');
  const [isTyping, setIsTyping] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const isSendingRef = useRef(false);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'end',
    });
  }, [messages, isTyping]);

  // Cancel any active request if the widget component unmounts.
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const cancelRequest = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  const handleSend = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    const messageContent = inputValue.trim();

    if (!messageContent || isSendingRef.current) {
      return;
    }

    isSendingRef.current = true;

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setInputValue('');
    setIsTyping(true);

    const userMessage: ChatMessage = {
      role: 'user',
      content: messageContent,
    };

    // The current message list length gives the new user message's index.
    const assistantIndex = messages.length + 1;
    let assistantMessage = '';
    let assistantMessageCreated = false;

    setMessages((previous) => [
      ...previous,
      userMessage,
    ]);

    try {
      if (!CHAT_ENDPOINT) {
        throw new Error('NEXT_PUBLIC_API_URL is not configured.');
      }

      const response = await fetch(CHAT_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          message: messageContent,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorDetails = await response.text();

        console.error(
          'Chat API request failed:',
          response.status,
          errorDetails,
        );

        throw new Error(`Chat API returned ${response.status}`);
      }

      if (!response.body) {
        throw new Error('The server did not return a response stream.');
      }

      // Add one assistant message and update it as chunks arrive.
      setMessages((previous) => [
        ...previous,
        {
          role: 'assistant',
          content: '',
        },
      ]);

      assistantMessageCreated = true;
      setIsTyping(false);

      const reader = response.body.getReader();
      const decoder = new TextDecoder();

      let buffer = '';

      const handleEvent = (rawEvent: string) => {
        const parsedEvent = parseSseEvent(rawEvent);

        if (!parsedEvent) {
          return;
        }

        const { event, data } = parsedEvent;

        if (event === 'done') {
          return;
        }

        if (event === 'error') {
          console.error('Chat stream error:', data);
          throw new Error('The server reported a streaming error.');
        }

        if (!data) {
          return;
        }

        assistantMessage += data;

        setMessages((previous) =>
          previous.map((message, index) =>
            index === assistantIndex
              ? {
                  ...message,
                  content: assistantMessage,
                }
              : message,
          ),
        );
      };

      try {
        while (true) {
          const { done, value } = await reader.read();

          if (done) {
            break;
          }

          // SSE events are separated by a blank line.
          buffer += decoder.decode(value, {
            stream: true,
          });

          buffer = buffer.replace(/\r\n/g, '\n');

          const events = buffer.split('\n\n');
          buffer = events.pop() ?? '';

          for (const rawEvent of events) {
            handleEvent(rawEvent);
          }
        }

        // Process any remaining bytes and the final buffered event.
        buffer += decoder.decode();

        buffer = buffer.replace(/\r\n/g, '\n');

        if (buffer.trim()) {
          handleEvent(buffer);
        }
      } finally {
        reader.releaseLock();
      }

      if (!assistantMessage.trim()) {
        setMessages((previous) =>
          previous.map((message, index) =>
            index === assistantIndex
              ? {
                  ...message,
                  content: 'I could not generate a response. Please try again.',
                }
              : message,
          ),
        );
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        return;
      }

      console.error('Chat Error:', error);

      const errorMessage =
        'Sorry, something went wrong. Please try again.';

      if (assistantMessageCreated) {
        setMessages((previous) =>
          previous.map((message, index) =>
            index === assistantIndex
              ? {
                  ...message,
                  content: assistantMessage
                    ? `${assistantMessage}\n\n${errorMessage}`
                    : errorMessage,
                }
              : message,
          ),
        );
      } else {
        setMessages((previous) => [
          ...previous,
          {
            role: 'assistant',
            content: errorMessage,
          },
        ]);
      }
    } finally {
      isSendingRef.current = false;
      abortControllerRef.current = null;
      setIsTyping(false);
    }
  };

  return (
    <>
      {/* Floating Chat Bubble */}
      <div className="fixed bottom-6 right-6 z-50">
        <motion.button
          type="button"
          onClick={() => setIsOpen((previous) => !previous)}
          whileHover={{ scale: 1.1 }}
          whileTap={{ scale: 0.9 }}
          aria-label={isOpen ? 'Close AI chat' : 'Open AI chat'}
          aria-expanded={isOpen}
          className="flex h-14 w-14 items-center justify-center rounded-full border border-indigo-500/20 bg-gradient-to-tr from-indigo-600 to-purple-600 text-white shadow-[0_4px_20px_rgba(99,102,241,0.55)] focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
        >
          {isOpen ? (
            <X className="h-6 w-6" />
          ) : (
            <Sparkles className="h-6 w-6 animate-pulse" />
          )}
        </motion.button>
      </div>

      {/* Chat Panel */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 100, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 100, scale: 0.95 }}
            transition={{
              type: 'spring',
              damping: 25,
              stiffness: 220,
            }}
            className="glass-panel fixed bottom-0 right-0 z-50 flex h-[55vh] w-full flex-col overflow-hidden rounded-t-3xl border border-white/10 shadow-2xl md:bottom-24 md:right-6 md:h-[450px] md:w-[360px] md:rounded-3xl"
            role="dialog"
            aria-label="AI portfolio chat"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-white/10 bg-slate-950/70 px-5 py-4">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600/20 text-indigo-400">
                  <Bot className="h-5 w-5" />
                </div>

                <div>
                  <h4 className="text-sm font-bold text-white">
                    Portfolio AI
                  </h4>

                  <span className="flex items-center gap-1 text-[10px] font-semibold text-emerald-400">
                    <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                    Ready to help
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close chat"
                className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-white/5 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Messages */}
            <div
              className="flex-1 space-y-4 overflow-y-auto bg-slate-900/10 p-4"
              aria-live="polite"
              aria-relevant="additions text"
            >
              {messages.map((message, index) => {
                const isUser = message.role === 'user';

                return (
                  <div
                    key={`${message.role}-${index}`}
                    className={`flex gap-2.5 ${
                      isUser ? 'justify-end' : 'justify-start'
                    }`}
                  >
                    {!isUser && (
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-indigo-500/10 bg-indigo-600/10 text-indigo-400">
                        <Bot className="h-4 w-4" />
                      </div>
                    )}

                    <div
                      className={`max-w-[82%] whitespace-pre-wrap break-words rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                        isUser
                          ? 'rounded-tr-none bg-indigo-600 text-white shadow-[0_2px_10px_rgba(99,102,241,0.2)]'
                          : 'rounded-tl-none border border-white/5 bg-slate-950/60 text-slate-200'
                      }`}
                    >
                      {message.content}
                    </div>

                    {isUser && (
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-purple-500/10 bg-purple-600/10 text-purple-400">
                        <User className="h-4 w-4" />
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Typing Indicator */}
              {isTyping && (
                <div className="flex justify-start gap-2.5">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-indigo-500/10 bg-indigo-600/10 text-indigo-400">
                    <Bot className="h-4 w-4" />
                  </div>

                  <div className="flex items-center gap-1.5 rounded-2xl rounded-tl-none border border-white/5 bg-slate-950/60 px-4 py-3.5">
                    <span
                      className="h-2 w-2 animate-bounce rounded-full bg-indigo-500"
                      style={{ animationDelay: '0ms' }}
                    />
                    <span
                      className="h-2 w-2 animate-bounce rounded-full bg-indigo-500"
                      style={{ animationDelay: '150ms' }}
                    />
                    <span
                      className="h-2 w-2 animate-bounce rounded-full bg-indigo-500"
                      style={{ animationDelay: '300ms' }}
                    />
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Input */}
            <form
              onSubmit={handleSend}
              className="flex gap-2 border-t border-white/10 bg-slate-950/70 p-3"
            >
              <input
                ref={inputRef}
                type="text"
                value={inputValue}
                onChange={(event) => setInputValue(event.target.value)}
                placeholder="Ask about my experience..."
                aria-label="Your message"
                autoComplete="off"
                className="min-w-0 flex-1 rounded-xl border border-white/5 bg-slate-900/60 px-4 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500/50 focus:outline-none"
              />

              {isTyping ? (
                <button
                  type="button"
                  onClick={cancelRequest}
                  aria-label="Stop generating response"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-700 text-white transition-colors hover:bg-slate-600"
                >
                  <X className="h-5 w-5" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!inputValue.trim()}
                  aria-label="Send message"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-md shadow-indigo-600/25 transition-all hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Send className="h-4.5 w-4.5" />
                </button>
              )}
            </form>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}