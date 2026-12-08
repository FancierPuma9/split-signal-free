import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import styles from './WordSearch.module.css';
import { MIN_QUERY, suggestWords } from './words/search';

interface WordSearchProps {
  /** Every word that can be guessed (see buildWordList); the answer is always among them. */
  words: readonly string[];
  /** Picking a suggestion is the guess. */
  onPick: (word: string) => void;
  disabled?: boolean;
  placeholder?: string;
  /** Shown under the box, e.g. why guessing is locked right now. */
  note?: string;
}

/**
 * A search box over a big word list: suggestions appear after three characters, at most eight,
 * and there is no browsing. Most words in the list are decoys, so finding the obvious word proves
 * nothing; picking one sends it as the guess.
 */
export function WordSearch({ words, onPick, disabled, placeholder, note }: WordSearchProps) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const suggestions = useMemo(() => suggestWords(words, query), [words, query]);
  const highlighted = Math.min(active, Math.max(0, suggestions.length - 1));

  const pick = (word: string) => {
    if (disabled) return;
    onPick(word);
    setQuery('');
    setActive(0);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((highlighted + 1) % Math.max(1, suggestions.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((highlighted - 1 + suggestions.length) % Math.max(1, suggestions.length));
    } else if (e.key === 'Enter') {
      const word = suggestions[highlighted];
      if (word) {
        e.preventDefault();
        pick(word);
      }
    } else if (e.key === 'Escape') {
      setQuery('');
    }
  };

  const typed = query.trim().length;
  return (
    <div className={styles.search}>
      <input
        className={styles.input}
        type="text"
        inputMode="search"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        placeholder={placeholder ?? 'Type your guess…'}
        value={query}
        disabled={disabled}
        aria-label="Search for your guess"
        aria-autocomplete="list"
        aria-controls={listId}
        aria-expanded={suggestions.length > 0}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      <ul id={listId} className={styles.suggestions} role="listbox" aria-label="Suggestions">
        {suggestions.map((word, i) => (
          <li key={word} role="option" aria-selected={i === highlighted}>
            <button
              type="button"
              className={i === highlighted ? styles.highlighted : undefined}
              disabled={disabled}
              onPointerEnter={() => setActive(i)}
              onClick={() => pick(word)}
            >
              {word}
            </button>
          </li>
        ))}
      </ul>
      <p className={styles.note}>
        {note ??
          (typed > 0 && typed < MIN_QUERY
            ? `Keep typing: suggestions start at ${MIN_QUERY} letters`
            : typed >= MIN_QUERY && suggestions.length === 0
              ? 'No word like that in the list'
              : 'Pick a suggestion to guess it')}
      </p>
    </div>
  );
}
