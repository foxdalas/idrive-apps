CXXFLAGS ?= -std=c++14 -O1 -g -Wall -Wextra -Werror -fsanitize=address,undefined
SRC := $(wildcard src/*.cpp)

test: build/tests
	./build/tests

build/tests: $(SRC) $(wildcard src/*.h) test/tests.cpp
	mkdir -p build
	$(CXX) $(CXXFLAGS) $(SRC) test/tests.cpp -o $@

clean:
	rm -rf build

.PHONY: test clean
