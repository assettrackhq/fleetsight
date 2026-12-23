// A port nothing is listening on, printed once and then released, for a stand nobody gave one.
import { createServer } from 'node:net';

const server = createServer();
server.listen(0, () => {
  console.log(server.address().port);
  server.close();
});
