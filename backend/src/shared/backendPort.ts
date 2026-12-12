// Use the same port for the API server and the frontend proxy.
// Reject an invalid PORT setting before either one starts.
export function getBackendPort(): number {
    const port = Number(process.env.PORT ?? 3000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('PORT must be an integer between 1 and 65535');
    }
    return port;
}
