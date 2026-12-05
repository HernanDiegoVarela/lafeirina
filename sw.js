/* La Feiriña · permite instalar la tienda como app en el celular.
   No guarda nada: los precios y el stock siempre se leen en vivo de la planilla. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
