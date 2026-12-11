; Ajustes do instalador do Nexo (electron-builder inclui este arquivo via build.nsis.include).

; Procura o Nexo.exe aberto pelo usuário atual. Devolve 0 em _RETURN se achou.
; Pelo nome exato: não pega o instalador (Nexo-Setup-x.exe) nem o desinstalador (Uninstall Nexo.exe).
!macro nexoFindApp _RETURN
  nsExec::Exec `"$SYSDIR\cmd.exe" /C tasklist /FI "USERNAME eq %USERNAME%" /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"${APP_EXECUTABLE_FILENAME}\""`
  Pop ${_RETURN}
!macroend

; Fecha o Nexo antes de instalar ou atualizar.
; A checagem padrão desiste depois de poucos segundos e mostra "Não é possível fechar o Nexo".
; Esta espera o app sair sozinho, fecha à força a cada 4 voltas e só pergunta depois de 40 voltas
; (meio minuto ou mais: cada consulta ao tasklist leva ~1 s). "Repetir" volta a forçar na hora.
!macro customCheckAppRunning
  !insertmacro nexoFindApp $R0
  ${if} $R0 == 0
    ${ifNot} ${isUpdated}
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK nexoStop
      Quit
    ${endIf}
    nexoStop:
    DetailPrint "$(appClosing)"
    ${ifNot} ${isUpdated}
      ; pedido normal primeiro (instalação manual com o app aberto)
      nsExec::Exec `"$SYSDIR\cmd.exe" /C taskkill /IM "${APP_EXECUTABLE_FILENAME}" /FI "USERNAME eq %USERNAME%"`
      Pop $R0
    ${endIf}
    StrCpy $R1 0
    nexoLoop:
      Sleep 500
      !insertmacro nexoFindApp $R0
      ${if} $R0 != 0
        Goto nexoClosed
      ${endIf}
      IntOp $R1 $R1 + 1
      ; na atualização o app já está saindo sozinho: só força na 4ª volta, e de novo a cada 4
      ; sem /T: todos os processos do Electron (janela, GPU, renderizadores) já se chamam Nexo.exe,
      ; e /T junto com o filtro de usuário faz o taskkill demorar uns 20 s
      IntOp $R2 $R1 % 4
      ${if} $R2 == 0
        nsExec::Exec `"$SYSDIR\cmd.exe" /C taskkill /F /IM "${APP_EXECUTABLE_FILENAME}" /FI "USERNAME eq %USERNAME%"`
        Pop $R0
      ${endIf}
      ${if} $R1 < 40
        Goto nexoLoop
      ${endIf}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY nexoRetry
      Quit
      nexoRetry:
      StrCpy $R1 3
      Goto nexoLoop
    nexoClosed:
    ; dá tempo de o Windows soltar os arquivos do app
    Sleep 800
  ${endIf}
  !ifndef BUILD_UNINSTALLER
    ; O desinstalador gerado pelo electron-builder 26 termina com 0xC0000374 (corrupção de heap)
    ; mesmo quando desinstala tudo certo. O instalador novo lê isso como falha, tenta de novo 5 vezes,
    ; mostra "Não é possível fechar o Nexo" e, se cancelar, o app fica só numa pasta temporária.
    ; Sem o UninstallString, uninstallOldVersion (que vem logo depois) não roda o desinstalador
    ; antigo: os arquivos novos vão por cima da pasta atual, já com o app fechado, e o registro é
    ; gravado de novo no fim. Fica aqui no fim para não apagar nada se o usuário cancelar acima.
    DeleteRegValue SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString
    DeleteRegValue HKEY_CURRENT_USER "${UNINSTALL_REGISTRY_KEY}" UninstallString
    !ifdef UNINSTALL_REGISTRY_KEY_2
      DeleteRegValue SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY_2}" UninstallString
      DeleteRegValue HKEY_CURRENT_USER "${UNINSTALL_REGISTRY_KEY_2}" UninstallString
    !endif
  !endif
!macroend

; Versões antigas instalavam como "LoL Overlay". Algumas máquinas ficaram com o registro na lista de
; apps sem o desinstalador: tira esse registro quebrado e apaga as pastas se estiverem vazias.
!macro customInstall
  ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\LoLOverlay" "InstallLocation"
  ${if} $R0 != ""
  ${andIf} $R0 != $INSTDIR
    ${ifNot} ${FileExists} "$R0\Desinstalar.exe"
      DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\LoLOverlay"
      RMDir "$R0\Nexo"
      RMDir "$R0"
    ${endIf}
  ${endIf}
!macroend
