import { useEffect, useRef } from 'react';

declare global {
  interface Window {
    Quill: any;
  }
}

interface TemplateEditorProps {
  value: string;
  onChange: (html: string) => void;
}

// Visual HTML editor, same component (Quill 1.3.7 via CDN) as karno-mail-service. The HTML it
// produces is ALWAYS sanitized server-side before being saved (see backend/src/adminRoutes.ts);
// this editor is never the only line of defense.
export default function TemplateEditor({ value, onChange }: TemplateEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const quillRef = useRef<any>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!containerRef.current || quillRef.current || !window.Quill) return;
    const quill = new window.Quill(containerRef.current, {
      theme: 'snow',
      modules: {
        toolbar: [
          ['bold', 'italic', 'underline', 'strike'],
          [{ header: [1, 2, 3, false] }],
          [{ list: 'ordered' }, { list: 'bullet' }],
          [{ align: [] }],
          [{ color: [] }],
          ['link', 'blockquote'],
          ['clean'],
        ],
      },
    });
    quill.root.innerHTML = value;
    quill.on('text-change', () => {
      onChangeRef.current(quill.root.innerHTML);
    });
    quillRef.current = quill;
  }, []);

  // Sincroniza contenido externo (p. ej. al cargar una plantilla distinta) sin pelear con el cursor.
  useEffect(() => {
    if (quillRef.current && quillRef.current.root.innerHTML !== value) {
      quillRef.current.root.innerHTML = value || '';
    }
  }, [value]);

  return <div ref={containerRef} style={{ minHeight: '220px', backgroundColor: 'white' }} />;
}
