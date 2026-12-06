# agent.d — root justfile. Packages: cd packages/<name> && just <recipe>

check:
    for p in packages/*/; do (cd "$p" && just check) || exit 1; done

fmt:
    for p in packages/*/; do (cd "$p" && just fmt) || exit 1; done
