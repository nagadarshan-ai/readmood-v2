/**
 * Loaded into the dev server with `--import`: answers Sarvam's API with fixed
 * replies, so a browser test needs no key and costs nothing. FAKE_SARVAM_LANG=kn
 * answers in Kannada. A book called "Broken" makes 105B fail.
 */
const realFetch = globalThis.fetch;
const kannada = process.env.FAKE_SARVAM_LANG === 'kn';

const HEARD = kannada
  ? ['ರಾಜು ಪ್ರವಾಸಿಗರಿಗೆ ಮಾಲ್ಗುಡಿ ತೋರಿಸುತ್ತಾನೆ.', 'ಅವನಿಗೆ ಹಣ ಬೇಕಿತ್ತು.', 'ನನಗೆ ಖಚಿತವಿಲ್ಲ.']
  : ['Raju shows tourists around Malgudi, and he meets Rosie, who loves to dance.', 'He tells people what they want to hear.', 'I am not sure why she trusts him.'];
const ANSWERS = kannada
  ? {
      recap_questions: { language: 'kn', questions: ['ರಾಜು ಏಕೆ ಮಾರ್ಗದರ್ಶಿಯಾದ?', 'ಮುಂದೆ ಏನಾಗಬಹುದು ಎಂದು ನಿಮಗೆ ಅನಿಸುತ್ತದೆ?'] },
      reading_recap: { language: 'kn', recap: 'ರಾಜು ಪ್ರವಾಸಿಗರಿಗೆ ಮಾಲ್ಗುಡಿ ತೋರಿಸುತ್ತಾನೆ ಎಂದು ನೀವು ಓದಿದಿರಿ. ಅವನಿಗೆ ಹಣ ಬೇಕಿತ್ತು.', revisit: ['ಮುಂದೆ ಏನಾಗುತ್ತದೆ'] },
    }
  : {
      recap_questions: { language: 'en', questions: ['How does Raju win people over?', 'What do you make of Rosie trusting him?'] },
      reading_recap: {
        language: 'en',
        recap: 'You read about Raju, who shows tourists around Malgudi and tells people what they want to hear. He met Rosie, who loves to dance.',
        revisit: ['why Rosie trusts Raju'],
      },
    };

/** Four seconds of silence as a WAV file. */
function silence() {
  const data = Buffer.alloc(8000 * 4, 128);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(8000, 24);
  head.writeUInt32LE(8000, 28);
  head.writeUInt16LE(1, 32);
  head.writeUInt16LE(8, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]).toString('base64');
}

let clips = 0;
globalThis.fetch = async (url, init) => {
  const { hostname, pathname } = new URL(typeof url === 'string' ? url : (url.url ?? url));
  if (hostname !== 'api.sarvam.ai') return realFetch(url, init);
  await new Promise((r) => setTimeout(r, 400));
  if (pathname === '/speech-to-text') return Response.json({ transcript: HEARD[clips++ % HEARD.length] });
  if (pathname === '/text-to-speech') return Response.json({ audios: [silence()] });
  const { response_format, messages } = JSON.parse(init.body);
  const answer = ANSWERS[response_format?.json_schema?.name];
  if (!answer || messages[0].content.includes('"title":"Broken"')) return new Response('', { status: 500 });
  return Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] });
};
