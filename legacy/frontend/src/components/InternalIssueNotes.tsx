import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';
import './InternalIssueNotes.css';

interface Note {
  id: string;
  author: string;
  content: string;
  createdAt: string;
}

export default function InternalIssueNotes({
  issueId,
  onChanged,
  scope = 'internal',
}: {
  issueId: string;
  scope?: 'internal' | 'customer';
  onChanged: () => void;
}) {
  const base = scope === 'customer' ? '/customer-issues' : '/internal-infrastructure/issues';
  const [notes, setNotes] = useState<Note[]>([]);
  const [author, setAuthor] = useState('');
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const data = await getJson<{ notes: Note[] }>(
          `${base}/${issueId}/notes`,
          controller.signal,
        );

        if (!controller.signal.aborted) {
          setNotes(data.notes);
          setError('');
        }
      } catch {
        if (!controller.signal.aborted) {
          setError('Unable to load notes.');
        }
      }
    }

    void load();
    return () => controller.abort();
  }, [issueId, reload, base]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!author.trim() || !content.trim() || busy) return;

    setBusy(true);
    setError('');

    try {
      const response = await fetch(
         `/api${base}/${issueId}/notes`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            author: author.trim(),
            content: content.trim(),
          }),
        },
      );

      if (!response.ok) {
        throw new Error(`Unable to save note (${response.status}).`);
      }

      setContent('');
      setReload(value => value + 1);
      onChanged();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Unable to save note.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="soc-notes">
      <h4>Investigation Notes</h4>

      <form onSubmit={event => void submit(event)}>
        <input
          aria-label="Engineer name"
          placeholder="Engineer name"
          value={author}
          maxLength={80}
          onChange={event => setAuthor(event.target.value)}
        />

        <textarea
          aria-label="Investigation note"
          placeholder="What did you investigate or discover?"
          value={content}
          maxLength={2000}
          rows={3}
          onChange={event => setContent(event.target.value)}
        />

        <button
          type="submit"
          disabled={busy || !author.trim() || !content.trim()}
        >
          {busy ? 'Saving...' : 'Add Investigation Note'}
        </button>
      </form>

      {error && <p role="alert">{error}</p>}

      <div className="soc-notes-list">
        {notes.map(note => (
          <article key={note.id}>
            <div>
              <strong>{note.author}</strong>
              <time>{new Date(note.createdAt).toLocaleString()}</time>
            </div>
            <p>{note.content}</p>
          </article>
        ))}

        {notes.length === 0 && !error && (
          <p>No investigation notes yet.</p>
        )}
      </div>
    </section>
  );
}
