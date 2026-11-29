# Molí + Canva: cómo dejarlo funcionando

En el **Proyector** del aula hay un botón **🎨 Canva**. Hace dos cosas:

- **Mientras no haya servidor:** abre Canva en otra pestaña. La persona pega el enlace público de su diseño y el diseño se muestra en la pizarra.
- **Con el servidor:** la persona pulsa **"Entrar a mi Canva"** y entra con su cuenta (por ejemplo con *Continuar con Google*). Ve sus diseños, elige uno y cada página llega como una diapositiva.

En las diapositivas que vienen de Canva aparecen dos botones más:

- **✏️ Editar en Canva** abre ese diseño en el **Canva original**, en otra pestaña y con la sesión de la persona.
- **🔄 Actualizar** vuelve a traer el diseño con los cambios hechos en Canva y reemplaza sus diapositivas.

> El editor de Canva no puede abrirse *dentro* de otra página: Canva lo bloquea por seguridad. Por eso se edita en su pestaña y se presenta en Molí.

Esta carpeta tiene el servidor pequeño (`worker.js`), que va en Cloudflare (gratis).

---

## Paso 1. Crear la integración en Canva *(lo haces tú)*

1. Entra a **https://www.canva.com/developers/integrations/connect-api** con tu cuenta de Canva.
2. Activa la **verificación en dos pasos** si Canva te la pide.
3. Pulsa **Create an integration** y elige **Public**, para que la pueda usar cualquier persona después de la revisión.
4. Pon de nombre **Aula de Molí**.
5. En **Scopes** (permisos) marca **solo** estos dos:
   - `design:meta:read` → *Read* (ver la lista de diseños)
   - `design:content:read` → *Read* (exportar páginas como imagen)
6. **Authentication → Add authentication** (URL de retorno): `https://moli-canva.TU-SUBDOMINIO.workers.dev/callback`. La dirección exacta la tendrás después del paso 2; puedes volver aquí a ponerla.
7. Copia el **Client ID**. Luego pulsa **Generate secret** y guarda el **Client secret** en un lugar seguro.
   ⚠️ El *Client secret* **nunca** se pone en GitHub ni en el `index.html`.

## Paso 2. Crear el servidor en Cloudflare

1. Crea una cuenta gratis en **https://dash.cloudflare.com/sign-up** *(lo haces tú)*.
2. Ve a **Workers & Pages → Create → Create Worker**, ponle de nombre `moli-canva` y pulsa **Deploy**.
3. Pulsa **Edit code**, borra todo, pega el contenido de `worker.js` y pulsa **Deploy**.
4. Arriba verás la dirección del servidor, por ejemplo `https://moli-canva.tu-subdominio.workers.dev`. Si la abres debe decir *"Servidor de Molí para Canva: funcionando ✅"*.
5. En **Settings → Variables and Secrets** agrega:

| Nombre | Tipo | Valor |
|---|---|---|
| `CANVA_CLIENT_ID` | Text | el Client ID del paso 1 |
| `ALLOWED_ORIGINS` | Text | `https://christianindg-alt.github.io` |
| `CANVA_CLIENT_SECRET` | **Secret** | el Client secret del paso 1 *(lo pegas tú)* |

6. Vuelve a Canva (paso 1.6) y pon la URL de retorno: `https://moli-canva.tu-subdominio.workers.dev/callback`.

## Paso 3. Conectar el aula con el servidor

En `index.html` busca esta línea:

```js
const CANVA_SERVIDOR = '';
```

y pon la dirección del paso 2.4, por ejemplo:

```js
const CANVA_SERVIDOR = 'https://moli-canva.tu-subdominio.workers.dev';
```

Sube el `index.html` actualizado a GitHub.

## Paso 4. Probar y enviar a revisión

1. Abre el aula, ve al **Proyector**, pulsa **🎨 Canva → Entrar a mi Canva** y entra con tu cuenta.
2. Elige un diseño: sus páginas deben aparecer como diapositivas.
3. Mientras Canva no apruebe la integración, **solo funcionará con tu cuenta**. Cuando todo esté bien, en canva.dev pulsa **Submit for review**. La revisión puede tardar días o semanas.

---

### Seguridad

- Molí solo pide permiso para **ver y exportar** diseños; no puede borrar ni modificar nada.
- La contraseña de cada persona la escribe en Canva o en Google, **nunca** en la página de Molí.
- El servidor no guarda datos de nadie. La sesión va cifrada en el navegador de cada persona, y el botón **Salir** la anula.
- Las diapositivas importadas se guardan en el navegador de quien las importó, como el resto de la presentación.
