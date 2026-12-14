# Memoria compartida entre proyectos · Ideas para evaluar

**Estado** — Las 15 propuestas están pendientes de evaluación. P0–P3 indican el orden sugerido para estudiarlas. La arquitectura y el alcance de la implementación siguen abiertos.

Varios productos pueden compartir tecnologías y a la vez tomar decisiones distintas. Queremos que cada proyecto conserve su conocimiento, elija qué comparte y pueda guardar su memoria en un repositorio Git independiente desde el primer día. Véase la [conversación con el proyecto original](https://github.com/ericrisco/rsc-harness/issues/406).

## Caso de prueba común

Atlas y Boreal son proyectos ficticios. La organización amplía de 30 a 45 días la conservación de borradores. Boreal tiene una excepción aprobada de 7 días. Un tercer proyecto comparte tecnología con Atlas y desconoce sus decisiones internas.

El asistente debería responder **45 días en Atlas y 7 en Boreal**, citar la fuente vigente y explicar la excepción. El tercer proyecto debería poder aprovechar una lección técnica compartida por Atlas sin recibir sus notas privadas.

## P0 · Compartir conocimiento sin perder el contexto

| Idea y referencia | Cómo la evaluaríamos |
| --- | --- |
| **1. Memoria en Git independiente.** Permitir que código y memoria tengan historiales separados incluso en un solo proyecto. | Probar cuatro configuraciones con la misma consulta. Memoria dentro del repo, en otro repo exclusivo, en uno compartido y en varios a la vez. Comprobar dónde queda cada escritura. |
| **2. Federación de memorias.** Cada proyecto decide qué publica y qué fuentes consulta. Conservar el origen y el ámbito de cada resultado. | Dar el mismo título a dos notas de distintos repos. Recuperar la correcta, compartir solo una lección de Atlas y comprobar que el tercer proyecto no recibe detalles privados. |
| **3. Ámbitos de organización, tecnología, proyecto y tarea.** Hacer explícitas las prioridades y las excepciones. | Explicar los 7 días de Boreal. Introducir dos reglas incompatibles de igual prioridad y comprobar que el asistente pide aclaración. |
| **4. Identidad estable por ámbito.** Probar una clave temática como `topic_key` de [Engram](https://github.com/Gentleman-Programming/engram). | Renombrar la nota y cambiar 30 por 45. Recuperar una única decisión vigente, conservar el historial y dejar intacta la excepción de Boreal. |
| **5. Ediciones concurrentes.** Complementar la resolución de conflictos de Git con una comprobación de versión como `expected_checksum` de [Basic Memory](https://docs.basicmemory.com/reference/mcp-tools-reference). | Dos asistentes editan la misma versión. Detectar la segunda escritura desactualizada y conservar ambas propuestas hasta conciliarlas. |

## P1 · Mantener la memoria fiable y útil entre sesiones

| Idea y referencia | Cómo la evaluaríamos |
| --- | --- |
| **6. Detectar cambios en el código citado.** Guardar una huella de los archivos de referencia, como en [Agentmem](https://github.com/virling/agentmem#code-aware-staleness). | Modificar o borrar un archivo citado y solicitar revisión. Un cambio en un archivo ajeno debería dejar la nota intacta. |
| **7. Procedencia y ciclo de vida.** Explorar `sources`, `generated`, `verified` y `stale_after` de [OKF](https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/SPEC.md). Como propuesta propia, distinguir borrador, propuesta, verificada, pendiente de revisión, sustituida y archivada. | Rastrear quién verificó una decisión y con qué evidencia. Comprobar que la regla de 30 días sigue accesible como antecedente y queda fuera de las recomendaciones vigentes. |
| **8. Recuperación progresiva.** Inspirarse en [Engram](https://github.com/Gentleman-Programming/engram) para consultar primero identificadores y títulos, después resúmenes y relaciones, y finalmente texto completo, evidencias e historial según la necesidad. | Comparar aciertos, calidad de las citas y tokens consumidos con la lectura completa de las notas. |
| **9. Traspaso entre asistentes.** Recoger lo resuelto, lo pendiente, las pruebas y la revisión de Git, siguiendo los [traspasos de Agentmem](https://github.com/virling/agentmem#handoffs-between-agents). | Iniciar la tarea en Claude Code y retomarla en Codex, y repetir en sentido inverso. Cambiar la revisión entre sesiones y comprobar qué vuelve a verificar el segundo asistente. |
| **10. Conservar los intentos fallidos.** Registrar qué se descartó, por qué, en qué versiones, con qué pruebas y qué alternativa funcionó. | Volver a plantear el problema. Evitar repetir el fallo en las mismas condiciones y reconsiderar la solución cuando cambie la versión afectada. |

## P2 · Conectar decisiones y medir su utilidad

| Idea y referencia | Cómo la evaluaríamos |
| --- | --- |
| **11. Grafo federado.** Explorar relaciones como «depende de», «sustituye a» y «es excepción de», con ámbito y procedencia. Tomar como referencias Basic Memory y quartz-okf. | Ante un cambio en una tecnología, identificar los proyectos afectados, explicar la ruta hasta cada decisión y respetar los límites de acceso. |
| **12. Aprender de PR integradas.** A partir de [PR memory de Agentmem](https://github.com/virling/agentmem#pr-memory-github-action), extraer decisiones, errores y patrones como propuestas enlazadas a la PR. | Revisar una corrección reutilizable y una excepción local. Comprobar que solo se comparte la primera tras su aprobación. |
| **13. Evaluación automática.** Inspirarse en los escenarios de [StrongDM](https://factory.strongdm.ai/) y la [rúbrica de RSC](https://github.com/ericrisco/rsc-harness/blob/v4.2.8/scripts/skill-behavior-rubric.md). Un posible comando sería `rsc memory eval`. | Comparar el mismo asistente con y sin memoria en casos reservados para evaluación. Medir recuperación, reutilización, respeto de excepciones, detección de conflictos y datos obsoletos, abstención ante evidencia insuficiente y coste en tokens. |

## P3 · Aprender del trabajo repetido

| Idea y referencia | Cómo la evaluaríamos |
| --- | --- |
| **14. Agente observador.** Explorar la detección de investigaciones repetidas y errores recurrentes, inspirada en la [experiencia de Stripe](https://stripe.dev/blog/stripes-payment-method-factory-orchestrating-agents-for-repeated-custom-integrations). | Comparar el tiempo ahorrado con el coste de observar y revisar sugerencias. Contar también los falsos positivos. |
| **15. Mejora de procedimientos y skills.** Convertir patrones recurrentes en cambios revisables, siguiendo la misma experiencia de Stripe. | Probar cada propuesta en tareas anteriores y nuevas. Revisar regresiones, calidad y coste antes de decidir si se adopta. |

## Decisión abierta sobre la arquitectura

| Alternativa | Ventaja que buscaríamos | Coste que conviene medir |
| --- | --- | --- |
| Ampliar RSC directamente | Aprovechar sus flujos actuales y facilitar contribuciones al proyecto original. | Mantener la compatibilidad con nuevas versiones de RSC y reutilizar el trabajo fuera de su entorno. |
| Crear un motor de memoria independiente e integrarlo en RSC | Reutilizar la misma memoria desde Codex, Claude Code y otros clientes mediante MCP. | Mantener una interfaz adicional, su distribución y las pruebas de integración. |

La primera comparación podría usar el caso de Atlas y Boreal en ambas alternativas. Para cada idea conviene anotar el resultado, la evidencia y la decisión de adoptarla, revisarla o descartarla.
