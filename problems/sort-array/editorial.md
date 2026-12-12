## Understanding Sorting

Sorting is the process of arranging elements in a specific order (usually ascending or descending). Think of it like:
- **Organizing books** on a shelf by title
- **Arranging playing cards** in your hand from lowest to highest
- **Sorting emails** by date or importance

### Why Do We Need Different Sorting Algorithms?

While all sorting algorithms achieve the same goal, they differ in:
- **Speed**: How fast they sort (especially for large datasets)
- **Memory**: How much extra space they need
- **Stability**: Whether they preserve the original order of equal elements
- **Complexity**: How difficult they are to implement and understand

There's no single "best" algorithm - the right choice depends on your specific needs!

### Prerequisites

Before diving into these algorithms, you should be familiar with:
- Basic array operations (accessing, modifying elements)
- Recursion (functions calling themselves)
- Big-O notation (O(n), O(n log n), etc.)
- Basic data structures (arrays, lists)

If any of these concepts are new to you, consider reviewing them first for better understanding.

---

## Key Concepts

Before we explore the algorithms, let's define some important terms:

**Stable Sorting**: A sorting algorithm is "stable" if it preserves the relative order of equal elements. 
- Example: If you have `[(5, "first"), (3, "x"), (5, "second")]` sorted by number, a stable sort keeps "first" before "second" among the 5s.
- Why it matters: Important when sorting complex objects with multiple fields.

**In-Place Sorting**: An algorithm that rearranges the original array. Strictly in-place algorithms use O(1) extra space; recursive versions may additionally use stack space.
- Example: Quick Sort rearranges elements within the original array.
- Why it matters: Critical when memory is limited.

**Divide and Conquer**: A strategy that breaks a problem into smaller subproblems, solves them, then combines the results.
- Example: Merge Sort divides the array in half, sorts each half, then merges them.
- Why it matters: Often leads to efficient O(n log n) algorithms.

**Comparison-Based Sorting**: Algorithms that sort by comparing pairs of elements.
- Example: Quick Sort, Merge Sort, Heap Sort all compare elements to determine order.
- Limitation: Cannot be faster than O(n log n) in worst case.
- Non-comparison alternatives: Counting Sort, Radix Sort can be faster for specific data types.

---

## Problem Analysis

Given an integer array `nums`, sort the array in ascending order and return it.

**Core Requirements:**

- Time complexity: O(n log n)
- Cannot use built-in sorting functions
- Implement classic sorting algorithms

---

## Solutions Overview

Properties below describe the implementations shown on this page. Stability means that equal keys retain their record order: `(2, A), (1, X), (2, B)` becomes `(1, X), (2, A), (2, B)`, never B before A. Identical integers alone cannot demonstrate record stability.

| Algorithm      | Average Time | Worst Time   | Space       | Stable | Best For            |
| -------------- | ------------ | ------------ | ----------- | ------ | ------------------- |
| Quick Sort     | O(n log n)   | O(n²)        | O(log n)    | No     | General use         |
| Merge Sort     | O(n log n)   | O(n log n)   | O(n)        | Yes    | Stable sorting      |
| Heap Sort      | O(n log n)   | O(n log n)   | O(1)        | No     | Space-constrained   |
| Counting Sort  | O(n + k)     | O(n + k)     | O(k)        | Not guaranteed for records | Small value range   |
| Radix Sort     | O(d × n)     | O(d × n)     | O(n + k)    | No for signed records | Integer sorting     |

---

## Solution 1: Quick Sort

**Difficulty**: ⭐⭐⭐

### Algorithm

Quick Sort uses the **divide and conquer** strategy:

1. Choose a pivot element (a reference value from the array)
2. Partition the array into two parts: elements less than pivot and elements greater than pivot
3. Recursively sort both parts

The key insight: After partitioning, the pivot is in its final sorted position!

### How It Works

The following two-way, endpoint-pivot example illustrates partitioning. The implementations below use three-way partitioning to handle duplicate values.

Let's sort `[3, 1, 4, 2]`:

**Initial Array**: `[3, 1, 4, 2]`

**Step 1**: Choose pivot = 2 (the last element)
- We'll rearrange so all elements < 2 are on the left, and all elements > 2 are on the right

**Step 2**: Partition process
```
Start: [3, 1, 4, 2]  (pivot = 2)
       
Compare 3 with 2: 3 > 2, leave it
Compare 1 with 2: 1 < 2, good position
Compare 4 with 2: 4 > 2, leave it

After partition: [1, 2, 4, 3]
                    ^
                 pivot is now in correct final position!
```

**Step 3**: Recursively sort left part `[1]` - already sorted!

**Step 4**: Recursively sort right part `[4, 3]`
```
Pivot = 3
After partition: [3, 4]
```

**Final Result**: `[1, 2, 3, 4]` ✓

### Implementation

Both implementations use three-way partitioning and process the smaller side first. Equal values are skipped together, and stack space stays O(log n).

```java
class Solution {
    public int[] sortArray(int[] nums) {
        // Sort the array in place and return it for the judge to check.
        if (nums != null) quickSort(nums, 0, nums.length - 1);
        return nums;
    }

    // Split each range into values below, equal to and above the pivot.
    private void quickSort(int[] nums, int left, int right) {
        while (left < right) {
            int pivot = nums[left + (right - left) / 2];
            int lt = left, i = left, gt = right;
            // Skip the entire group of equal values on later passes.
            while (i <= gt) {
                if (nums[i] < pivot) swap(nums, lt++, i++);
                // Check index i again because the value coming from the right has not been compared yet.
                else if (nums[i] > pivot) swap(nums, i, gt--);
                else i++;
            }
            // Use recursion only on the smaller side to keep the call stack short.
            if (lt - left < right - gt) {
                quickSort(nums, left, lt - 1);
                left = gt + 1;
            } else {
                quickSort(nums, gt + 1, right);
                right = lt - 1;
            }
        }
    }

    // Use a temporary variable so swapping two values cannot overwrite either one.
    private void swap(int[] nums, int i, int j) {
        int temp = nums[i];
        nums[i] = nums[j];
        nums[j] = temp;
    }
}
```

```python
import random

class Solution:
    def sortArray(self, nums: list[int]) -> list[int]:
        # Each pair marks the first and last index of a range still to sort.
        stack = [(0, len(nums) - 1)]
        while stack:
            left, right = stack.pop()
            while left < right:
                lt, gt = self._three_way_partition(nums, left, right)
                # Work on the smaller side first so the stack keeps only a few pending ranges.
                if lt - left < right - gt:
                    stack.append((gt + 1, right))
                    right = lt - 1
                else:
                    stack.append((left, lt - 1))
                    left = gt + 1
        return nums

    def _three_way_partition(self, nums: list[int], left: int, right: int) -> tuple[int, int]:
        # Return the boundaries of the group equal to this randomly chosen pivot.
        pivot = nums[random.randint(left, right)]
        lt, i, gt = left, left, right
        # Within this range, values before lt are smaller and values after gt are larger.
        # The equal group starts at lt and ends just before i.
        # Only positions i through gt still need a comparison.
        while i <= gt:
            if nums[i] < pivot:
                nums[lt], nums[i] = nums[i], nums[lt]
                lt += 1
                i += 1
            elif nums[i] > pivot:
                # Check i again because the value moved from gt has not been compared yet.
                nums[gt], nums[i] = nums[i], nums[gt]
                gt -= 1
            else:
                i += 1
        return lt, gt
```

### Complexity Analysis

- **Time Complexity:**
  - Average: O(n log n) - each level of recursion processes n elements, and there are log n levels
  - Worst: O(n²) with repeatedly unbalanced partitions; three-way partitioning prevents the all-equal case from causing this
  - Best: O(n) when all values are equal and one three-way partition completes the sort

- **Space Complexity:** O(log n), because only the smaller partition grows the recursion or pending-work stack

### Optimization Tips

1. **Median-of-three**: Choose the median of left, middle, and right elements to reduce common bad partitions; this does not guarantee O(n log n)
2. **Small array optimization**: Use insertion sort for small subarrays (typically < 10 elements) since it has better constants
3. **Three-way partitioning**: Handle arrays with many duplicate elements by creating three partitions: < pivot, = pivot, > pivot

---

## Solution 2: Merge Sort

**Difficulty**: ⭐⭐

### Algorithm

Merge Sort is a stable divide-and-conquer algorithm that's easier to understand than Quick Sort:

1. Divide array into two halves
2. Recursively sort both halves
3. Merge the two sorted subarrays

The "merge" step is the key: combining two sorted arrays into one sorted array is straightforward!

### Implementation

```java
class Solution {
    public int[] sortArray(int[] nums) {
        if (nums == null || nums.length <= 1) {
            return nums;
        }
        // Reuse the same temporary array for every merge.
        int[] temp = new int[nums.length];
        mergeSort(nums, 0, nums.length - 1, temp);
        return nums;
    }
    
    // Sort each half before combining the two ordered ranges.
    private void mergeSort(int[] nums, int left, int right, int[] temp) {
        if (left >= right) {
            return;
        }
        
        int mid = left + (right - left) / 2;
        mergeSort(nums, left, mid, temp);
        mergeSort(nums, mid + 1, right, temp);
        merge(nums, left, mid, right, temp);
    }
    
    private void merge(int[] nums, int left, int mid, int right, int[] temp) {
        // Copy unread values so merging into nums cannot overwrite either sorted half.
        for (int i = left; i <= right; i++) {
            temp[i] = nums[i];
        }
        
        // Read both halves of temp with i and j, and write the next value to nums at k.
        int i = left;
        int j = mid + 1;
        int k = left;
        
        while (i <= mid && j <= right) {
            // Prefer the left half on ties to preserve the order of equal values.
            if (temp[i] <= temp[j]) {
                nums[k++] = temp[i++];
            } else {
                nums[k++] = temp[j++];
            }
        }
        
        while (i <= mid) {
            nums[k++] = temp[i++];
        }
        while (j <= right) {
            nums[k++] = temp[j++];
        }
    }
}
```

```python
class Solution:
    def sortArray(self, nums: list[int]) -> list[int]:
        if len(nums) <= 1:
            return nums
        # Both ends of the range are included, so the last index is one less than the length.
        self._merge_sort(nums, 0, len(nums) - 1)
        return nums

    # Sort both halves before merging them into the original list.
    def _merge_sort(self, nums: list[int], left: int, right: int) -> None:
        if left >= right:
            return
        mid = left + (right - left) // 2
        self._merge_sort(nums, left, mid)
        self._merge_sort(nums, mid + 1, right)
        self._merge(nums, left, mid, right)

    def _merge(self, nums: list[int], left: int, mid: int, right: int) -> None:
        # Copy the range first so writing into nums cannot overwrite unread values.
        temp = nums[left:right + 1]
        # Read the copy with i and j, starting at zero for the left half.
        # Write to the original list with k, starting at left.
        i = 0
        j = mid - left + 1
        k = left
        length = right - left + 1

        while i <= mid - left and j < length:
            # Prefer the left half on ties to preserve the order of equal values.
            if temp[i] <= temp[j]:
                nums[k] = temp[i]
                i += 1
            else:
                nums[k] = temp[j]
                j += 1
            k += 1

        while i <= mid - left:
            nums[k] = temp[i]
            i += 1
            k += 1
        while j < length:
            nums[k] = temp[j]
            j += 1
            k += 1
```

### Complexity Analysis

- **Time Complexity:** O(n log n) in all cases - very predictable performance!
- **Space Complexity:** O(n) for temporary array

### Characteristics

- **Stable sorting**: Relative order of equal elements is preserved (notice the `<=` in the merge step)
- **Consistent performance**: O(n log n) even in worst case, unlike Quick Sort
- **Space overhead**: Requires extra O(n) space for the temporary array

---

## Solution 3: Heap Sort

**Difficulty**: ⭐⭐⭐⭐

### Algorithm

Heap Sort uses the **heap** data structure (a binary tree where parent >= children):

1. Build a max heap (parent >= children) from the array
2. Swap heap root (maximum value) with last element
3. Restore heap property for the reduced heap
4. Repeat steps 2-3 until sorted

This is an in-place algorithm, making it memory-efficient!

### Implementation

```java
class Solution {
    public int[] sortArray(int[] nums) {
        if (nums == null || nums.length <= 1) {
            return nums;
        }
        
        int n = nums.length;
        
        // Start with the last parent so each child already heads a valid heap when its parent is checked.
        for (int i = n / 2 - 1; i >= 0; i--) {
            heapify(nums, n, i);
        }
        
        // Move the largest value to the end and shrink the heap by one.
        for (int i = n - 1; i > 0; i--) {
            swap(nums, 0, i);
            heapify(nums, i, 0);
        }
        
        return nums;
    }
    
    private void heapify(int[] nums, int n, int i) {
        // Swap with the larger child until both children are no larger than their parent.
        while (true) {
            int largest = i;
            int left = 2 * i + 1;
            int right = left + 1;
            if (left < n && nums[left] > nums[largest]) largest = left;
            if (right < n && nums[right] > nums[largest]) largest = right;
            if (largest == i) return;
            swap(nums, i, largest);
            i = largest;
        }
    }
    
    // Use a temporary variable so swapping two values cannot overwrite either one.
    private void swap(int[] nums, int i, int j) {
        int temp = nums[i];
        nums[i] = nums[j];
        nums[j] = temp;
    }
}
```

```python
class Solution:
    def sortArray(self, nums: list[int]) -> list[int]:
        if len(nums) <= 1:
            return nums

        n = len(nums)

        # Start with the last parent so each child already heads a valid heap when its parent is checked.
        for i in range(n // 2 - 1, -1, -1):
            self._heapify(nums, n, i)

        # Move the largest value to the end and shrink the heap by one.
        for i in range(n - 1, 0, -1):
            nums[0], nums[i] = nums[i], nums[0]
            self._heapify(nums, i, 0)

        return nums

    def _heapify(self, nums: list[int], n: int, i: int) -> None:
        # Swap with the larger child until both children are no larger than their parent.
        while True:
            largest = i
            left = 2 * i + 1
            right = left + 1
            if left < n and nums[left] > nums[largest]:
                largest = left
            if right < n and nums[right] > nums[largest]:
                largest = right
            if largest == i:
                return
            nums[i], nums[largest] = nums[largest], nums[i]
            i = largest
```

### Complexity Analysis

- **Time Complexity:** O(n log n) in all cases
- **Space Complexity:** O(1) - truly in-place sorting with only a few variables!

### Characteristics

- **Space efficient**: O(1) extra space - best among O(n log n) algorithms
- **Worst-case guarantee**: Always O(n log n), never degrades like Quick Sort can
- **Unstable**: Relative order may change for equal elements
- **Cache unfriendly**: Non-sequential memory access pattern can be slower in practice than Merge/Quick Sort

---

## Solution 4: Counting Sort

**Difficulty**: ⭐⭐

### Algorithm

Non-comparison sorting algorithm, suitable for small value ranges:

1. Count occurrences of each value
2. Visit values from minimum to maximum
3. Reconstruct each integer as many times as its frequency

This frequency-only variant does not preserve record identities. A stable record-sorting variant instead uses cumulative counts to assign positions in a separate output array, placing equal-key records in their original order.

This is lightning-fast when the value range is small!

### Implementation

```java
class Solution {
    public int[] sortArray(int[] nums) {
        if (nums == null || nums.length <= 1) {
            return nums;
        }
        
        int min = Integer.MAX_VALUE;
        int max = Integer.MIN_VALUE;
        for (int num : nums) {
            min = Math.min(min, num);
            max = Math.max(max, num);
        }
        
        // The allowed range from -50000 to 50000 needs at most 100001 counters.
        // Subtract min so even the smallest negative number gets index zero.
        int range = max - min + 1;
        int[] count = new int[range];
        for (int num : nums) {
            count[num - min]++;
        }
        
        // Write each number as often as it occurred, starting with the smallest.
        int index = 0;
        for (int i = 0; i < range; i++) {
            while (count[i]-- > 0) {
                nums[index++] = i + min;
            }
        }
        
        return nums;
    }
}
```

```python
class Solution:
    def sortArray(self, nums: list[int]) -> list[int]:
        if len(nums) <= 1:
            return nums

        min_val = min(nums)
        max_val = max(nums)

        # The allowed range from -50000 to 50000 needs at most 100001 counters.
        # Subtract min_val so even the smallest negative number gets index zero.
        count = [0] * (max_val - min_val + 1)
        for num in nums:
            count[num - min_val] += 1

        # Write each number as often as it occurred, starting with the smallest.
        index = 0
        for i, cnt in enumerate(count):
            for _ in range(cnt):
                nums[index] = i + min_val
                index += 1

        return nums
```

### Complexity Analysis

- **Time Complexity:** O(n + k) where k is the value range (max - min + 1)
- **Space Complexity:** O(k)

### Use Cases

- Small value range (e.g., -50000 to 50000)
- Many duplicate elements
- Not suitable for large value ranges (would use too much memory)

---

## Solution 5: Radix Sort

**Difficulty**: ⭐⭐⭐⭐

### Algorithm

Sort by digit position, from least significant to most significant digit:

1. Sort by ones digit
2. Sort by tens digit
3. Sort by hundreds digit
4. Continue until all digits processed

Uses counting sort as a subroutine for each digit!

### Implementation

```java
import java.util.*;

class Solution {
    public int[] sortArray(int[] nums) {
        if (nums == null || nums.length <= 1) {
            return nums;
        }
        
        // Sort negative and nonnegative numbers in separate groups.
        List<Integer> positive = new ArrayList<>();
        List<Integer> negative = new ArrayList<>();
        
        for (int num : nums) {
            if (num >= 0) {
                positive.add(num);
            } else {
                // All inputs are at least -50000, so changing the sign fits in an int.
                negative.add(-num);
            }
        }
        
        if (!positive.isEmpty()) {
            radixSort(positive);
        }
        if (!negative.isEmpty()) {
            radixSort(negative);
            // Reverse the absolute values because -10 comes before -2.
            Collections.reverse(negative);
        }
        
        // Restore negative signs, then append the sorted nonnegative values.
        int index = 0;
        for (int num : negative) {
            nums[index++] = -num;
        }
        for (int num : positive) {
            nums[index++] = num;
        }
        
        return nums;
    }
    
    private void radixSort(List<Integer> list) {
        if (list.isEmpty()) return;
        
        int max = Collections.max(list);
        
        // Sort by the ones digit first, then the tens digit and so on.
        // Since the largest absolute value is 50000, multiplying exp by ten stays within int range.
        for (int exp = 1; max / exp > 0; exp *= 10) {
            countingSortByDigit(list, exp);
        }
    }
    
    private void countingSortByDigit(List<Integer> list, int exp) {
        int n = list.size();
        int[] output = new int[n];
        int[] count = new int[10];
        
        for (int num : list) {
            int digit = (num / exp) % 10;
            count[digit]++;
        }
        
        // Add up the counts so each digit points one slot past its last output position.
        for (int i = 1; i < 10; i++) {
            count[i] += count[i - 1];
        }
        
        // Work backward to keep numbers with the same digit in their previous order.
        for (int i = n - 1; i >= 0; i--) {
            int num = list.get(i);
            int digit = (num / exp) % 10;
            output[count[digit] - 1] = num;
            count[digit]--;
        }
        
        for (int i = 0; i < n; i++) {
            list.set(i, output[i]);
        }
    }
}
```

```python
class Solution:
    def sortArray(self, nums: list[int]) -> list[int]:
        if len(nums) <= 1:
            return nums

        # Sort negative and nonnegative numbers in separate groups.
        positive = [n for n in nums if n >= 0]
        # Remove the signs so the digit sorter only sees nonnegative values.
        negative = [-n for n in nums if n < 0]

        if positive:
            self._radix_sort(positive)
        if negative:
            self._radix_sort(negative)
            # Reverse the absolute values because -10 comes before -2.
            negative.reverse()

        # Restore negative signs, then append the sorted nonnegative values.
        index = 0
        for num in negative:
            nums[index] = -num
            index += 1
        for num in positive:
            nums[index] = num
            index += 1

        return nums

    def _radix_sort(self, lst: list[int]) -> None:
        if not lst:
            return
        max_val = max(lst)
        # Start with the ones digit and move one place to the left on each pass.
        exp = 1
        while max_val // exp > 0:
            self._counting_sort_by_digit(lst, exp)
            exp *= 10

    def _counting_sort_by_digit(self, lst: list[int], exp: int) -> None:
        n = len(lst)
        output = [0] * n
        count = [0] * 10

        for num in lst:
            digit = (num // exp) % 10
            count[digit] += 1

        # Add up the counts so each digit points one slot past its last output position.
        for i in range(1, 10):
            count[i] += count[i - 1]

        # Work backward to keep numbers with the same digit in their previous order.
        for i in range(n - 1, -1, -1):
            digit = (lst[i] // exp) % 10
            output[count[digit] - 1] = lst[i]
            count[digit] -= 1

        for i in range(n):
            lst[i] = output[i]
```

### Complexity Analysis

- **Time Complexity:** O(d × n) where d is the number of digits
- **Space Complexity:** O(n + 10) for output and count arrays

### Characteristics

- Efficient when d (number of digits) is small
- Each digit pass is stable; reversing the negative group would reverse equal-key records, so this implementation is intended for plain integers.
- Only works for integers (or can be adapted for strings)
- Requires extra space

## Algorithm Selection Guide

### Decision Tree

```
Start
  |
  Do you need stable sorting?
  |-- Yes → Merge Sort
  |
  |-- No → Space constrained?
      |-- Yes → Heap Sort
      |
      |-- No → Small value range?
          |-- Yes → Counting Sort
          |
          |-- No → Quick Sort
```

### Practical Recommendations

**1. General use: Quick Sort**

- Best average performance
- Space efficient
- Most commonly used in practice

**2. Need Stability: Merge Sort**

- Preserves order of equal elements
- Best for linked lists
- Predictable performance

**3. Space Constrained: Heap Sort**

- O(1) extra space
- Guaranteed O(n log n) performance
- Good when memory is limited

**4. Integers with Small Range: Counting Sort**

- O(n) time complexity - fastest possible!
- Perfect for specific use cases
- Used internally by Radix Sort

**5. Many Duplicates: Three-way Quick Sort**

- Optimized for duplicate elements
- Avoids Quick Sort performance degradation
- Professional-grade optimization

---

## Common Pitfalls

### 1. Quick Sort Pivot Selection

**Wrong:** Always choosing first or last element

```java
// With sorted input, choosing the last value can leave almost the whole range to sort again.
int pivot = nums[right];
```
```python
# With sorted input, choosing the last value can leave almost the whole range to sort again.
pivot = nums[right]
```

**Alternative:** Choose a random pivot value from the active subarray. This reduces dependence on input order, but does not guarantee worst-case O(n log n). The complete solution above also uses three-way partitioning for duplicates.

```java
// Add one because nextInt excludes its upper bound.
int pivotIndex = java.util.concurrent.ThreadLocalRandom.current().nextInt(left, right + 1);
int pivot = nums[pivotIndex];
```
```python
import random
# Add one because randrange excludes its upper bound.
pivot_index = random.randrange(left, right + 1)
pivot = nums[pivot_index]
```

### 2. Merge Sort Memory Allocation

**Correct, with repeated allocation:** Creating a temporary array during each merge (as in the Python solution above). Peak auxiliary space remains O(n), while the total number of allocated elements across all merges is O(n log n).

```java
// Allocating inside each merge creates repeated temporary arrays.
int[] temp = new int[right - left + 1];
```
```python
# This slice allocates a new temporary list for each merge.
temp = nums[left:right + 1]
```

**Optional allocation optimization:** Reuse one temporary array. This reduces cumulative allocation to O(n); the merge still copies the active range into the buffer before reading it. Time remains O(n log n) and peak auxiliary space remains O(n).

```java
// Allocate once before recursion and pass the buffer to each merge.
int[] temp = new int[nums.length];
```
```python
# Allocate once before recursion and pass the buffer to each merge.
temp = [0] * len(nums)
```

### 3. Heap Sort Index Calculation

**Wrong:** Incorrect child indices (1-indexed formula)

```java
// These formulas assume the root is at index 1, but nums starts at index 0.
int left = i * 2;
int right = i * 2 + 1;
```
```python
# These formulas assume the root is at index 1, but nums starts at index 0.
left = i * 2
right = i * 2 + 1
```

**Correct:** Proper 0-indexed calculation

```java
// A zero-based heap stores children at 2 * i + 1 and 2 * i + 2.
int left = 2 * i + 1;
int right = 2 * i + 2;
```
```python
# A zero-based heap stores children at 2 * i + 1 and 2 * i + 2.
left = 2 * i + 1
right = 2 * i + 2
```

### 4. Integer Overflow

**Wrong:** Potential overflow when calculating mid

```java
// For larger arrays, left + right may overflow a Java int.
int mid = (left + right) / 2;
```

**Correct:** Safe calculation

```java
// Avoid adding two potentially large indices when 0 <= left <= right.
int mid = left + (right - left) / 2;
```
```python
# Python integers can grow as needed, so this formula simply matches the Java version.
mid = left + (right - left) // 2
```

---

## Performance Comparison

### Test Cases

```java
// Start with values in no particular order.
[5, 2, 3, 1, 8, 7, 6, 4]

// Check an array that is already sorted.
[1, 2, 3, 4, 5, 6, 7, 8]

// Try the same values in reverse order.
[8, 7, 6, 5, 4, 3, 2, 1]

// Check that repeated values keep their original counts.
[5, 5, 5, 1, 1, 1, 3, 3]
```

```python
# Start with values in no particular order.
[5, 2, 3, 1, 8, 7, 6, 4]

# Check an array that is already sorted.
[1, 2, 3, 4, 5, 6, 7, 8]

# Try the same values in reverse order.
[8, 7, 6, 5, 4, 3, 2, 1]

# Check that repeated values keep their original counts.
[5, 5, 5, 1, 1, 1, 3, 3]
```

### Measuring Performance

No reproducible benchmark results are bundled with this project. Compare algorithms with the same runtime, machine, input sizes, and repeated warm-up/measurement runs. Include sorted, reverse-sorted, and duplicate-heavy inputs; pivot heuristics do not eliminate every Quick Sort worst case.
