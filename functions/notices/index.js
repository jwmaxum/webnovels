import { servePublicContentPage } from '../../server/public-content-pages.mjs';

export const onRequest = context => servePublicContentPage(context);
