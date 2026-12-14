#include "bindings/bindings.h"

// KaonaTogether.swift: SharePlay heard from launch (a guest without an account plays nothing first).
extern "C" void kaona_launch(void);

int main(int argc, char * argv[]) {
	kaona_launch();
	ffi::start_app();
	return 0;
}
