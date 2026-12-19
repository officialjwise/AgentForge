cd ~/src/AgentForge/build/linux-integration || exit 1
find . -type f \( -name "*.bpf.o" -o -name "*.skel.h" -o \( -perm -u+x ! -name "*.sh" ! -path "*/CMakeFiles/*" \) \) -print0 | sort -z | xargs -0 sha256sum
