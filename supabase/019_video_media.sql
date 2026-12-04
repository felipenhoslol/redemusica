-- Habilita upload de vídeos (até 30 MB) no bucket público "media" para Posts e Mensagens.
-- Rode uma vez no SQL Editor do Supabase.

update storage.buckets
set
  file_size_limit = 31457280,
  allowed_mime_types = array[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'video/mp4',
    'video/webm',
    'video/quicktime',
    'video/ogg'
  ]
where id = 'media';
