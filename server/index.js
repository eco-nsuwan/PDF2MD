import { createApp } from './app.js';

const PORT = Number(process.env.PORT || 3000);
const app = createApp();

app.listen(PORT, () => {
  console.log(`\n  PDF2MD server is running at http://localhost:${PORT}\n`);
});

