/**
 * Loaded into the test server (node --import): stands in for Sarvam and Google
 * Books, at about their real speed. Any search gets 12 books, the next one for
 * the same reader 4 more, and then none.
 */
const TITLES = ['Lantern', 'Monsoon', 'Orchard', 'Quicksilver', 'Harbour', 'Zenith', 'Cardamom', 'Nightfall', 'Bluebird', 'Granite', 'Whistle', 'Juniper', 'Velvet', 'Thimble', 'Saffron', 'Glacier'];
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const realFetch = globalThis.fetch;

globalThis.fetch = async (url, init) => {
  const href = String(url);
  if (href.endsWith('/v1/chat/completions')) {
    const { messages, stream, response_format } = JSON.parse(init.body);
    if (response_format.json_schema.name !== 'book_picks') return json({}, 500);
    const seen = messages[0].content.split('avoid repeating: ')[1].split('\n')[0];
    const books = (seen === 'none' ? TITLES.slice(0, 12) : TITLES).map((t) => ({ title: t, author: `${t}son`, reason: `${t} suits this mood.` }));
    const text = JSON.stringify({ books });
    if (!stream) return sleep(3000).then(() => json({ choices: [{ message: { content: text } }] }));
    const body = new ReadableStream({
      async start(out) {
        await sleep(500);
        for (let i = 0; i < text.length; i += 12) {
          out.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(i, i + 12) } }] })}\n\n`));
          await sleep(40);
        }
        out.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
        out.close();
      },
    });
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  }
  if (href.endsWith('/v2/systemone')) {
    await sleep(200);
    const { questions } = JSON.parse(init.body);
    return json({ answers: Object.fromEntries(Object.keys(questions).map((id) => [id, { noul: 0.9 }])) });
  }
  if (href.startsWith('https://api.sarvam.ai/')) return json({}, 500);
  if (href.includes('googleapis.com/books')) {
    await sleep(300);
    const title = decodeURIComponent(/intitle:([^+&]+)/.exec(href)?.[1] ?? '');
    return json({ items: [{ id: title, volumeInfo: { title, authors: [`${title}son`], description: `${title} is a novel about people finding their way.`, categories: ['Fiction'], language: 'en', pageCount: 300 } }] });
  }
  return realFetch(url, init);
};
