import { createApp } from './app';
import { createProblemRouter } from './routes/problemRoutes';
import { ProblemService } from './services/problemService';
import { getBackendPort } from './shared/backendPort';

const port = getBackendPort();

// Finish database recovery before accepting requests on the local machine.
async function start() {
    const service = await ProblemService.open();
    const server = createApp(createProblemRouter(service)).listen(port, '127.0.0.1', () => {
        console.log(`JustCode backend running on http://localhost:${port}`);
    });
    server.once('error', error => {
        service.practice.close();
        console.error('Cannot start backend:', error.message);
        process.exitCode = 1;
    });
    // Stop accepting new requests while pending submissions finish.
    const shutdown = () => {
        process.removeListener('SIGINT', shutdown);
        process.removeListener('SIGTERM', shutdown);
        server.close();
        // Keep the database open until judges finish, even if their clients disconnect.
        process.once('beforeExit', () => service.practice.close());
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
}

void start().catch(error => {
    console.error('Cannot initialize JustCode:', error.message);
    process.exitCode = 1;
});
