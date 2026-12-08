# KIRO Editor para quem cria vídeos curtos

**Primeiro usuário: Renato.** A saída é um vídeo curto vertical que ele consegue revisar e publicar sem aprender outra timeline. O vídeo original não é descartado ao arquivar. O editor tem um passo por vez: Importação → Corte seco → Velocidade → Volume → Cortes → Legendas → Publicação.

## Fluxo principal

1. Importe um clipe: ele entra na montagem. Se não abrir, reconecte o original ou uma conversão equivalente de mesma duração. A edição fica no lugar.
2. Escute a proposta do corte seco antes de aprovar. O editor lê a faixa de áudio separada do vídeo no aparelho, inclusive em MOV ou MP4 que tenham uma faixa compatível. Se a análise não estiver disponível ou tiver dúvida, siga com a fala intacta. Cortes nas pontas ficam fora desse modo nesta fase, para o histórico permitir recuperar o que foi removido.
3. Em **Meus projetos**, use **Baixar projeto com mídias** para guardar um arquivo editável `.kiroproj` (até 512 MB), além do vídeo final. Abra esse arquivo em outro navegador como uma cópia independente. O navegador ainda precisa aceitar os codecs das mídias. A opção só da edição em JSON continua válida e requer os originais.
4. Na revisão, a imagem, o Play e as ações ficam no mesmo card. Em **Volume**, Baixo, Normal e Alto significam 60%, 100% e 140% do original na edição. Não mudam o volume geral do aparelho. Aplique Play para ouvir o nível escolhido.
5. Em **Publicação**, verifique proporção, formato de saída e zona segura. A exportação é local e usa os codecs que o navegador oferece; WebM não deve ser apresentado como MP4.

## Critérios para considerar o fluxo pronto para o Renato

- No Safari de um iPhone físico, importar um MOV da câmera (anotar se H.264 ou HEVC). Confirmar separadamente imagem, som e leitura da faixa para corte seco.
- Usar um clipe com duas falas e cerca de dois segundos de pausa. Conferir os finais das palavras na prévia, aprovar, restaurar e verificar que o original continua disponível após recarregar.
- Exportar em 9:16, abrir o arquivo gerado e checar imagem, áudio e sincronia. Testar a saída MP4 em dispositivo que a ofereça; validar o caminho WebM separadamente.
- Fechar e reabrir uma edição, retomar a etapa salva e abrir uma cópia com as mídias em um perfil limpo. Validar também a recuperação quando o armazenamento está cheio ou a mídia precisa ser reconectada.

## Depois do fluxo principal

1. **Modelo de série**, reaproveitando formato, estilo de legenda e estrutura de gancho, desenvolvimento e desfecho, sem reaproveitar o vídeo. Começar com um modelo para Pai Filho Pai.
2. **Pré-publicação em uma tela**, com vídeo, capa escolhida, legenda pronta para copiar e verificação das áreas cobertas pela interface das redes.
3. **Legendas mais rápidas, sempre revisáveis**, sem esconder o original ou exigir ferramentas de edição avançadas.

Contas, preços, cobrança e serviços de nuvem ficam para outra etapa. Não complicar a edição básica para antecipar essa estrutura.


A extração de áudio usa [Mediabunny 1.66.5](https://www.npmjs.com/package/mediabunny/v/1.66.5), com [licença MPL-2.0 e fonte](../public/licenses/mediabunny-MPL-2.0.txt). Não há envio de mídia para servidor.
