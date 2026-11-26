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

// Editor visual HTML, mismo componente (Quill 1.3.7 vía CDN) que karno-mail-service. El HTML que
// produce se sanea SIEMPRE en el servidor antes de guardarse (ver backend/src/adminRoutes.ts);
// este editor nunca es la única línea de defensa.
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
