import { useEffect } from 'react';
import { IconCheck } from './Icons.jsx';

export default function Toast({ message, onDone }) {
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(onDone, 2200);
    return () => clearTimeout(t);
  }, [message, onDone]);
  if (!message) return null;
  return (
    <div className="toast" role="status" key={message.id}>
      <span className="ok"><IconCheck size={15} sw={2.6} /></span>{message.text}
    </div>
  );
}
