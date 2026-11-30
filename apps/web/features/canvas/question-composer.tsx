import { Button } from '@nivik/ui';
import { PaperPlaneRight } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n/provider';
import type { QuestionView } from '@/lib/stores/run-store';
import styles from './canvas.module.css';

export function QuestionComposer({
  question,
  onAnswer,
}: {
  question: QuestionView;
  onAnswer(text: string): void;
}) {
  const copy = useT().canvas;
  const [text, setText] = useState('');
  const [sent, setSent] = useState(false);
  const section = useRef<HTMLFieldSetElement>(null);
  const choices = question.choices ?? [];

  useEffect(() => {
    section.current?.querySelector<HTMLElement>('button, input')?.focus();
  }, []);

  function send(answer: string) {
    if (!sent && answer.trim()) {
      setSent(true);
      onAnswer(answer.trim());
    }
  }

  return (
    <fieldset
      ref={section}
      className={styles.question}
      disabled={sent}
      aria-labelledby="canvas-question"
    >
      <p id="canvas-question">{question.text}</p>
      {choices.length > 0 && (
        <div className={styles.questionChoices}>
          {choices.map((choice, index) => (
            <Button key={`${index}-${choice}`} size="sm" onClick={() => send(choice)}>
              {choice}
            </Button>
          ))}
        </div>
      )}
      {(question.allowFreeText || choices.length === 0) && (
        <form
          className={styles.composer}
          onSubmit={(event) => {
            event.preventDefault();
            send(text);
          }}
        >
          <input
            className={styles.input}
            aria-label={copy.answerQuestion}
            placeholder={copy.answerQuestion}
            value={text}
            maxLength={4000}
            onChange={(event) => setText(event.target.value)}
          />
          <button
            type="submit"
            className={styles.submit}
            aria-label={copy.sendAnswer}
            disabled={!text.trim()}
          >
            <PaperPlaneRight size={20} weight="fill" aria-hidden="true" />
          </button>
        </form>
      )}
    </fieldset>
  );
}
