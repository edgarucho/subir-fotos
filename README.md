# subir-fotos

Página para que cada cliente suba las fotos de su pedido, directo a Google Drive y en calidad original.

- `index.html`: la página del cliente (GitHub Pages). Cada link lleva `?p=` con la clave del pedido.
- `gas/`: programa de Google Apps Script. Recibe las fotos en Drive, cuida el límite del paquete y muestra el panel del dueño.
- `pruebas/`: servidor que imita a Drive con cortes y fallas a propósito, y la prueba con un celular simulado.
