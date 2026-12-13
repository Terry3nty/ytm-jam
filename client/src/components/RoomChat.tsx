import { useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import { LIMITS, type ChatMessage } from '@ytm-jam/shared';

interface RoomChatProps {
  messages: ChatMessage[];
  onSend: (text: string) => void;
}

export function RoomChat({ messages, onSend }: RoomChatProps) {
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = list.scrollHeight;
  }, [messages]);

  return (
    <section className="rounded-2xl border border-zinc-800 bg-zinc-900/80 shadow-xl">
      <div className="flex items-baseline justify-between gap-3 border-b border-zinc-800 px-4 py-3">
        <h2 className="text-sm font-semibold text-zinc-100">Room chat</h2>
        <p className="text-[11px] text-zinc-500">
          {messages.length}/{LIMITS.MAX_CHAT_MESSAGES} · clears at 20 · not saved
        </p>
      </div>

      <div ref={listRef} className="h-52 space-y-2 overflow-y-auto px-4 py-3">
        {messages.length === 0 ? (
          <p className="text-sm text-zinc-500">
            Say something. Leave the jam and this thread is gone. Come back and it starts empty.
          </p>
        ) : (
          messages.map((message) => (
            <p key={message.id} className="text-sm leading-snug">
              <span className="font-medium text-rose-300">{message.name}</span>{' '}
              <span className="text-zinc-200">{message.text}</span>
            </p>
          ))
        )}
      </div>

      <form
        className="flex gap-2 border-t border-zinc-800 p-3"
        onSubmit={(event) => {
          event.preventDefault();
          const text = draft.trim();
          if (!text) return;
          onSend(text);
          setDraft('');
        }}
      >
        <input
          type="text"
          value={draft}
          maxLength={LIMITS.MAX_CHAT_MESSAGE_LENGTH}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Message the room"
          className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-rose-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={!draft.trim()}
          className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-rose-600 text-white hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-40 transition"
          aria-label="Send message"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </section>
  );
}
