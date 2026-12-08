import net from 'node:net';

// Ask the OS for an available loopback port (also avoids Windows excluded ranges).
export const availablePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    server.close((error) => {
      if (error) reject(error);
      else if (address && typeof address !== 'string') resolve(address.port);
      else reject(new Error('No loopback TCP port was allocated'));
    });
  });
});
