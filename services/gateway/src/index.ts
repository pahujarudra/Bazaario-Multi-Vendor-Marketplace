import { envInt } from '@market/shared';
import { createGateway } from './app';

const port = envInt('GATEWAY_PORT', 3000);
const app = createGateway();
app.listen(port, '0.0.0.0', () => console.log(`[gateway] listening on http://localhost:${port}`));
