# subir-fotos

Página para que cada cliente suba las fotos de su pedido, directo a Google Drive y en calidad original.

- `publico/index.html`: la página del cliente, en https://subetusfotos.web.app (Firebase Hosting, proyecto invitaciones-foto-graciela). La clave del pedido va al final de la dirección.
- `gas/`: programa de Google Apps Script. Recibe las fotos en Drive, cuida el límite del paquete y muestra el panel del dueño.
- `pruebas/`: servidor que imita a Drive con cortes y fallas a propósito, y la prueba con un celular simulado.
Publicar la página: se sube `publico/index.html` a main y se ejecuta `publicar` (carpeta `publicar/`, proyecto de Apps Script "Publicar subetusfotos").
