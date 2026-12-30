(define (request-animation-frame callback)
  (js-invoke window request-animation-frame (js-closure callback)))

(define (cancel-animation-frame request-id)
  (js-invoke window cancel-animation-frame request-id))


(define (scroll-to! options)
  (cond [(and (pair? options)
              (number? (car options))
              (number? (cdr options)))
         (js-invoke window scroll-to (car options) (cdr options))]
        [(js-object? options)
         (js-invoke window scroll-to options)]
        [else 
         (console-error (format "scroll-to!: expected pair of numbers or js-object: ~a" options))]))


(define (scroll-by! options)
  (cond [(and (pair? options)
              (number? (car options))
              (number? (cdr options)))
         (js-invoke window scroll-by (car options) (cdr options))]
        [(js-object? options)
         (js-invoke window scroll-by options)]
        [else 
         (console-error (format "scroll-by!: expected pair of numbers or js-object: ~a" options))]))